package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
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

func HandlePlayer(conn *websocket.Conn, room *Room, principal *data.Principal, ctx context.Context) {
	if conn == nil || room == nil || principal == nil || !principal.IsAuthenticated() {
		if conn != nil {
			conn.Close(websocket.StatusPolicyViolation, "authentication required")
		}
		return
	}

	connectionCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	player := &Player{
		Conn:           conn,
		Principal:      *principal,
		Outgoing:       make(chan string, 10),
		LastActive:     time.Now(),
		ReconnectToken: uuid.NewString(),
		cancel:         cancel,
		Type:           humanPlayer,
	}

	status, reason := websocket.StatusNormalClosure, "connection closed"
	defer func() {
		if recovered := recover(); recovered != nil {
			fmt.Printf("panic in HandlePlayer: %v\n", recovered)
			status, reason = websocket.StatusInternalError, "internal server error"
		}
		conn.Close(status, reason)
	}()
	username := principal.DisplayName()

	if err := player.write(connectionCtx, buildWelcomeMessage(username), room.settings.WriteTimeout); err != nil {
		return
	}
	joinResult := make(chan error, 1)
	if err := deliver(connectionCtx, room, room.join, joinRequest{player: player, result: joinResult}); err != nil {
		if errors.Is(err, ErrRoomClosed) {
			status, reason = closeRoomClosed, "room closed"
		}
		return
	}
	// The room may seat the player from here on, even if this connection is
	// already gone, so it must always be told about the end of it.
	defer player.unregister(room)

	select {
	case err := <-joinResult:
		if errors.Is(err, ErrRoomFull) {
			status, reason = closeRoomFull, "room full"
		}
		if err != nil {
			return
		}
	case <-connectionCtx.Done():
		return
	case <-room.done:
		status, reason = closeRoomClosed, "room closed"
		return
	}

	group, groupCtx := errgroup.WithContext(connectionCtx)
	group.Go(func() error {
		return readMessages(player, room, username, groupCtx)
	})
	group.Go(func() error {
		return writeMessages(player, groupCtx, username, room.settings.WriteTimeout)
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
			conn.Close(closeRoomClosed, "room closed")
			return ErrRoomClosed
		}
	})

	_ = group.Wait()
	room.updateSessionActivity(username)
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
	msg := fmt.Sprintf("Welcome, %s!\n", username)
	return msg
}

func readMessages(player *Player, room *Room, username string, ctx context.Context) (err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("panic in readMessages for %s: %v", username, recovered)
		}
	}()

	for {
		_, data, err := player.Conn.Read(ctx)
		if err != nil {
			return err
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
			message = strings.TrimSpace(message)

			if message == "" {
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
			formatted := fmt.Sprintf("[%s]: %s\n", username, message)
			if err := deliver(ctx, room, room.broadcast, formatted); err != nil {
				return err
			}

		case "draw_stroke":
			var stroke DrawStroke
			if err := json.Unmarshal(event.Data, &stroke); err != nil {
				continue
			}
			player.markActive()
			room.mu.Lock()
			roundActive := room.RoundState == RoundStateStarted
			room.mu.Unlock()
			if !roundActive {
				continue
			}

			stroke.ActorID = player.Principal.ID()
			stroke.From = player.Principal.DisplayName()
			stroke.RoomCode = room.roomCode
			if err := deliver(ctx, room, room.drawStroke, stroke); err != nil {
				return err
			}

		}

	}
}

func writeMessages(player *Player, ctx context.Context, username string, timeout time.Duration) (err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("panic in writeMessages for %s: %v", username, recovered)
		}
	}()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case message, ok := <-player.Outgoing:
			if !ok {
				return nil
			}
			if err := player.write(ctx, message, timeout); err != nil {
				return fmt.Errorf("write message for %s: %w", username, err)
			}
		}
	}
}

// handleCommand returns an error if the connection should end.
func handleCommand(ctx context.Context, player *Player, room *Room, command string) error {
	parts := strings.Fields(command)
	if len(parts) == 0 {
		return nil
	}

	switch parts[0] {
	case "/players":
		return deliver(ctx, room, room.listPlayers, player)

	case "/stats":
		player.Mu.Lock()
		stats := fmt.Sprintf("Your Stats:\n")
		stats += fmt.Sprintf("  Messages sent: %d\n", player.MessagesSent)
		stats += fmt.Sprintf("  Messages received: %d\n", player.MessagesRecv)
		stats += fmt.Sprintf("  Last active: %s ago\n",
			time.Since(player.LastActive).Round(time.Second))
		player.Mu.Unlock()

		select {
		case player.Outgoing <- stats:
		default:
		}

	case "/msg":
		if len(parts) < 3 {
			select {
			case player.Outgoing <- "Usage: /msg <username> <message>\n":
			default:
			}
			return nil
		}

		targetUsername := parts[1]
		messageText := strings.Join(parts[2:], " ")

		targetplayer, err := room.findPlayerByUsername(targetUsername)
		if err != nil {
			select {
			case player.Outgoing <- fmt.Sprintf("User '%s' not found\n", targetUsername):
			default:
			}
			return nil
		}

		privateMsg := fmt.Sprintf("[From %s]: %s\n", player.Principal.DisplayName(), messageText)
		select {
		case targetplayer.Outgoing <- privateMsg:
		default:
			select {
			case player.Outgoing <- fmt.Sprintf("%s's inbox is full\n", targetUsername):
			default:
			}
			return nil
		}

		select {
		case player.Outgoing <- fmt.Sprintf("Message sent to %s\n", targetUsername):
		default:
		}

	case "/history":
		count := 20
		if len(parts) > 1 {
			if _, err := fmt.Sscanf(parts[1], "%d", &count); err != nil {
				select {
				case player.Outgoing <- "Usage: /history [count]\n":
				default:
				}
				return nil
			}
		}
		if count > 100 {
			count = 100
		}
		room.sendHistory(player, count)

	case "/token":
		room.sessionsMu.Lock()
		session := room.sessions[player.Principal.DisplayName()]
		room.sessionsMu.Unlock()

		if session != nil {
			msg := fmt.Sprintf("Your reconnect token:\n")
			msg += fmt.Sprintf("   reconnect:%s:%s\n", player.Principal.DisplayName(), session.ReconnectToken)
			select {
			case player.Outgoing <- msg:
			default:
			}
		}

	case "/quit":
		// Written directly, because the queue is not flushed before closing.
		_ = player.write(ctx, "Goodbye!\n", room.settings.WriteTimeout)
		player.quit.Store(true)
		player.unregister(room)
		player.closeWith(closePlayerQuit, "player quit")
		return errPlayerQuit

	case "/guess":
		if len(parts) < 2 {
			select {
			case player.Outgoing <- "Usage: /guess <word>\n":
			default:
			}
			return nil
		}
		room.mu.Lock()
		gameID := room.gameID
		roundNo := room.currentRoundNo
		room.mu.Unlock()
		if err := room.SubmitGuess(ctx, SubmitGuessCommand{
			ParticipantID: player.Principal.ID(),
			Text:          strings.Join(parts[1:], " "),
			GameID:        gameID,
			RoundNo:       roundNo,
		}); err != nil {
			select {
			case player.Outgoing <- "Unable to submit guess":
			default:
			}
		}
	default:
		select {
		case player.Outgoing <- fmt.Sprintf("Unknown: %s\n", parts[0]):
		default:
		}
	}
	return nil
}
