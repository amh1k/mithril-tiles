package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"strings"
	"time"

	"github.com/coder/websocket"
	"golang.org/x/sync/errgroup"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

// curl -X POST http://localhost:4000/v1/guest-sessions \
//   -H "Content-Type: application/json" \
//   -d '{"display_name":"Player One"}'

var (
	errPlayerQuit      = errors.New("player quit")
	errSessionReplaced = errors.New("session replaced")
)

type IncomingEvent struct {
	Type string          `json:"type"`
	Data json.RawMessage `json:"data"`
}

// ServePlayer connects a player to the room obtained for them. If that room
// closed because it was still empty, they join a new one with the same code.
func (rm *RoomManager) ServePlayer(ctx context.Context, conn *websocket.Conn, room *Room, principal *data.Principal) {
	if servePlayer(ctx, conn, room, principal) {
		return
	}
	room, err := rm.GetOrCreateRoom(room.roomCode, *principal)
	if errors.Is(err, ErrShuttingDown) {
		conn.Close(websocket.StatusServiceRestart, "service restart")
		return
	}
	if err != nil {
		conn.Close(websocket.StatusTryAgainLater, "room unavailable")
		return
	}
	HandlePlayer(conn, room, principal, ctx)
}

// HandlePlayer runs a player's connection until it ends.
func HandlePlayer(conn *websocket.Conn, room *Room, principal *data.Principal, ctx context.Context) {
	if conn == nil || room == nil || principal == nil || !principal.IsAuthenticated() {
		if conn != nil {
			conn.Close(websocket.StatusPolicyViolation, "authentication required")
		}
		return
	}
	if !servePlayer(ctx, conn, room, principal) {
		conn.Close(closeRoomClosed, "room closed")
	}
}

// servePlayer returns false, with the connection still open, if the room closed
// for being empty before the player got a seat.
func servePlayer(ctx context.Context, conn *websocket.Conn, room *Room, principal *data.Principal) (served bool) {
	room.connections.Add(1)
	defer room.connections.Add(-1)
	connectionCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	player := &Player{
		Conn:       conn,
		Principal:  *principal,
		Outgoing:   make(chan string, outgoingQueueSize),
		LastActive: time.Now(),
		cancel:     cancel,
		Type:       humanPlayer,
	}

	served = true
	status, reason := websocket.StatusNormalClosure, "connection closed"
	roomClosed := func() {
		served = !room.closedEmpty.Load()
		status, reason = room.closeStatus()
	}
	defer func() {
		if recovered := recover(); recovered != nil {
			slog.Error("connection panicked", "room_code", room.roomCode, "panic", recovered, "stack", string(debug.Stack()))
			served = true
			status, reason = websocket.StatusInternalError, "internal server error"
		}
		if served {
			conn.Close(status, reason)
		}
	}()
	username := player.name()

	if err := player.write(connectionCtx, buildWelcomeMessage(username), room.settings.WriteTimeout); err != nil {
		return
	}
	joinResult := make(chan error, 1)
	if err := deliver(connectionCtx, room, room.join, joinRequest{player: player, result: joinResult}); err != nil {
		if errors.Is(err, ErrRoomClosed) {
			roomClosed()
		}
		return
	}
	// The room may seat the player from here on, even if this connection is
	// already gone, so it must always be told about the end of it.
	defer player.unregister(room)

	select {
	case err := <-joinResult:
		switch {
		case errors.Is(err, ErrRoomFull):
			status, reason = closeRoomFull, "room full"
		case errors.Is(err, ErrRoomClosed):
			roomClosed()
		}
		if err != nil {
			return
		}
	case <-connectionCtx.Done():
		return
	case <-room.done:
		roomClosed()
		return
	}

	group, groupCtx := errgroup.WithContext(connectionCtx)
	group.Go(func() error {
		return readMessages(player, room, username, groupCtx)
	})
	group.Go(func() error {
		return writeMessages(groupCtx, player, room)
	})
	group.Go(func() error {
		return keepAlive(player, groupCtx, room.settings.PingInterval, room.settings.PingTimeout)
	})
	group.Go(func() error {
		select {
		case <-groupCtx.Done():
			return groupCtx.Err()
		case <-room.done:
			// Close before the group is canceled, which would cut the connection.
			conn.Close(room.closeStatus())
			return ErrRoomClosed
		}
	})

	_ = group.Wait()
	return
}

// deliver hands a value to the room loop, giving up if either side is gone.
func deliver[T any](ctx context.Context, room *Room, channel chan<- T, value T) error {
	select {
	case channel <- value:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-room.done:
		return ErrRoomClosed
	}
}

// keepAlive ends the connection when the client stops answering pings. The
// reader has to be running, because it processes the answers.
func keepAlive(player *Player, ctx context.Context, interval, timeout time.Duration) error {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
		pingCtx, cancel := context.WithTimeout(ctx, timeout)
		err := player.Conn.Ping(pingCtx)
		cancel()
		if err != nil {
			return fmt.Errorf("ping %s: %w", player.Principal.DisplayName(), err)
		}
		player.markActive()
	}
}

func (p *Player) write(ctx context.Context, message string, timeout time.Duration) error {
	writeCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	return p.Conn.Write(writeCtx, websocket.MessageText, []byte(message))
}

func buildWelcomeMessage(username string) string {
	return fmt.Sprintf("Welcome, %s!\n", username)
}

// readMessages must not take room.mu: a room that panicked may never release it.
//
// Chat and guesses that were read are handed over even if the connection ends
// meanwhile. The room learns about the end afterwards, so they still count.
func readMessages(player *Player, room *Room, username string, ctx context.Context) (err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("panic in readMessages for %s: %v", username, recovered)
		}
	}()

	player.Conn.SetReadLimit(maxIncomingBytes)
	limits := newMessageLimits()
	for {
		_, data, err := player.Conn.Read(ctx)
		if err != nil {
			return err
		}
		if !limits.total.Allow() {
			player.closeWith(websocket.StatusPolicyViolation, "too many messages")
			return errFlooding
		}
		if player.replaced.Load() {
			return errSessionReplaced
		}
		var event IncomingEvent
		if err := json.Unmarshal(data, &event); err != nil {
			continue
		}
		switch event.Type {
		case "chat_message":
			var message string
			if err := json.Unmarshal(event.Data, &message); err != nil {
				continue
			}
			player.markActive()
			message = cleanText(message)
			if message == "" || !player.acceptChat(limits, message) {
				continue
			}
			player.Mu.Lock()
			player.MessagesRecv++
			player.Mu.Unlock()
			if strings.HasPrefix(message, "/") {
				if err := handleCommand(ctx, player, room, message); err != nil {
					return err
				}
				continue
			}
			if err := deliver(context.WithoutCancel(ctx), room, room.chat, ChatMessage{from: player, text: message}); err != nil {
				return err
			}

		case "draw_stroke":
			var stroke DrawStroke
			if !limits.strokes.Allow() || json.Unmarshal(event.Data, &stroke) != nil || !stroke.valid() {
				continue
			}
			player.markActive()
			stroke.ActorID = player.Principal.ID()
			stroke.From = player.name()
			stroke.RoomCode = room.roomCode
			if err := deliver(ctx, room, room.drawStroke, stroke); err != nil {
				return err
			}

		}

	}
}

func writeMessages(ctx context.Context, player *Player, room *Room) (err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("panic in writeMessages for %s: %v", player.name(), recovered)
		}
	}()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case message := <-player.Outgoing:
			if err := player.write(ctx, message, room.settings.WriteTimeout); err != nil {
				return fmt.Errorf("write message for %s: %w", player.name(), err)
			}
			if player.needsCanvas.Load() && len(player.Outgoing) == 0 {
				if err := deliver(ctx, room, room.skippedStrokes, player); err != nil {
					return err
				}
			}
		}
	}
}
