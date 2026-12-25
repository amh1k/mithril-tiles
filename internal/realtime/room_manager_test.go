package realtime

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

func newTestManager(t *testing.T, change func(*RoomSettings)) *RoomManager {
	t.Helper()
	manager := NewRoomManager(&fakeLifecycle{})
	settings := fastSettings()
	settings.EmptyRoomGrace = time.Hour
	if change != nil {
		change(&settings)
	}
	manager.SetRoomSettings(settings)
	return manager
}

func openRoom(t *testing.T, manager *RoomManager, code string, principal data.Principal) *Room {
	t.Helper()
	room, err := manager.GetOrCreateRoom(code, principal)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(room.close)
	return room
}

func waitUntilGone(t *testing.T, manager *RoomManager, code string) {
	t.Helper()
	eventually(t, "the room is removed", func() bool {
		_, err := manager.FindRoom(code)
		manager.mu.Lock()
		defer manager.mu.Unlock()
		return errors.Is(err, ErrRoomNotFound) && manager.rooms[code] == nil
	})
}

// joinNewLobby shortens the grace period only once somebody is in the room, which
// could otherwise close before a slow test has joined it.
func joinNewLobby(t *testing.T, manager *RoomManager, code string, host data.Principal, grace time.Duration) (*Room, *Player) {
	t.Helper()
	settings := manager.roomSettings
	settings.EmptyRoomGrace = time.Hour
	manager.SetRoomSettings(settings)
	room := openRoom(t, manager, code, host)
	player := join(t, room, host)
	room.mu.Lock()
	room.settings.EmptyRoomGrace = grace
	room.mu.Unlock()
	return room, player
}

func TestEmptyLobbiesClose(t *testing.T) {
	manager := newTestManager(t, func(settings *RoomSettings) {
		settings.EmptyRoomGrace = 50 * time.Millisecond
		settings.ReconnectGrace = 50 * time.Millisecond
	})
	host := guest("Host")

	openRoom(t, manager, "NOBODY", host)
	waitUntilGone(t, manager, "NOBODY")

	room, player := joinNewLobby(t, manager, "ONLYBOTS", host, 50*time.Millisecond)
	addBot(t, room, host, "Bot")
	select {
	case <-room.done:
		t.Fatal("a room with a player was closed")
	case <-time.After(150 * time.Millisecond):
	}
	disconnect(room, player)
	waitUntilGone(t, manager, "ONLYBOTS")
}

func TestFailedStartInAnEmptyRoomClosesIt(t *testing.T) {
	saving, release := make(chan struct{}), make(chan struct{})
	manager := NewRoomManager(&fakeLifecycle{onStartGame: func(int) error { close(saving); <-release; return errDatabaseDown }})
	settings := fastSettings()
	manager.SetRoomSettings(settings)
	host := guest("Host")
	room, hostPlayer := joinNewLobby(t, manager, "FAILED", host, 20*time.Millisecond)
	players := []*Player{hostPlayer, join(t, room, guest("Other"))}
	go func() { _ = startGame(room, host) }()
	<-saving
	for _, player := range players {
		removeForGood(room, player)
	}
	close(release)
	waitUntilGone(t, manager, "FAILED")
}

func TestRoomLimits(t *testing.T) {
	manager := newTestManager(t, nil)
	manager.SetRoomLimits(6, 5)
	greedy := guest("Greedy")
	first := openRoom(t, manager, "ROOM0", greedy)
	for i := range 4 {
		openRoom(t, manager, fmt.Sprintf("ROOM%d", i+1), greedy)
	}
	if _, err := manager.GetOrCreateRoom("ROOM5", greedy); !errors.Is(err, ErrTooManyRooms) {
		t.Fatalf("expected ErrTooManyRooms, got %v", err)
	}
	if err := manager.CanJoin("ROOM5", greedy); !errors.Is(err, ErrTooManyRooms) {
		t.Fatalf("expected ErrTooManyRooms, got %v", err)
	}
	openRoom(t, manager, "ROOM0", greedy) // joining an open room is always possible
	other := guest("Other")
	openRoom(t, manager, "OTHER", other)
	if _, err := manager.GetOrCreateRoom("OTHER2", other); !errors.Is(err, ErrServerFull) {
		t.Fatalf("expected ErrServerFull, got %v", err)
	}

	first.closeIfEmpty()
	openRoom(t, manager, "ROOM5", greedy)
}

func TestClosedRoomIsReplacedAndDoesNotRemoveItsSuccessor(t *testing.T) {
	manager := newTestManager(t, nil)
	host := guest("Host")
	old := openRoom(t, manager, "AGAIN", host)
	old.close() // not yet removed
	next := openRoom(t, manager, "AGAIN", host)
	if next == old {
		t.Fatal("a closed room was handed out")
	}
	old.deleteRoom("AGAIN")
	if found, err := manager.FindRoom("AGAIN"); err != nil || found != next {
		t.Fatal("removing the old room removed the new one")
	}
}

func TestPlayerIsMovedWhenTheRoomClosesUnderneath(t *testing.T) {
	manager := newTestManager(t, nil)
	principal := guest("Joiner")
	old := openRoom(t, manager, "MOVED", principal)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		old.closeIfEmpty() // after the handler got the room, before the player joins
		manager.ServePlayer(r.Context(), conn, old, &principal)
	}))
	t.Cleanup(server.Close)

	client := dial(t, "ws"+strings.TrimPrefix(server.URL, "http"), "Joiner")
	client.await("room_snapshot")
	room, err := manager.FindRoom("MOVED")
	if err != nil || room == old {
		t.Fatal("the player was not moved to a new room")
	}
	room.close()
	client.awaitClose(closeRoomClosed)
}

// Either the player is seated and the room stays, or the room closes and the
// player is told. Nothing in between.
func TestClosingAndJoiningExcludeEachOther(t *testing.T) {
	for range 200 {
		room, err := NewRoom("RACE", &fakeLifecycle{}, func(string) {})
		if err != nil {
			t.Fatal(err)
		}
		go room.Run()
		player := &Player{Type: humanPlayer, Principal: guest("Racer"), Outgoing: make(chan string, 10)}
		result := make(chan error, 1)
		go room.closeIfEmpty()
		joined := deliver(context.Background(), room, room.join, joinRequest{player: player, result: result})
		if joined == nil {
			joined = <-result
		}
		room.mu.Lock()
		closed, seated := room.ctx.Err() != nil, room.players[player]
		room.mu.Unlock()
		if seated == closed || seated != (joined == nil) {
			t.Fatalf("seated=%t closed=%t error=%v", seated, closed, joined)
		}
		room.close()
	}
}
