package realtime

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestShutdownAbandonsGamesAndAsksPlayersToReconnect(t *testing.T) {
	manager := newTestManager(t, func(settings *RoomSettings) { settings.RoundDuration = time.Hour })
	lifecycle := manager.gameLifecycle.(*fakeLifecycle)
	host, other := guest("Host"), guest("Other")
	playing := openRoom(t, manager, "PLAYING", host)
	openRoom(t, manager, "LOBBY", other)
	url := newRoomServer(t, playing, host, other)
	clients := []*wsClient{dial(t, url, "Host")}
	clients[0].await("room_snapshot")
	clients = append(clients, dial(t, url, "Other"))
	clients[1].await("room_snapshot")
	if err := startGame(playing, host); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := manager.Shutdown(ctx); err != nil {
		t.Fatal(err)
	}
	if !lifecycle.read(func() bool { return len(lifecycle.abandoned) == 1 && lifecycle.abandoned[0].RoomCode == "PLAYING" }) {
		t.Fatalf("expected one abandoned game, got %+v", lifecycle.abandoned)
	}
	for _, client := range clients {
		client.awaitClose(websocket.StatusServiceRestart)
	}
	if _, err := manager.GetOrCreateRoom("LATE", host); !errors.Is(err, ErrShuttingDown) {
		t.Fatalf("expected ErrShuttingDown, got %v", err)
	}
}

func TestShutdownAbandonsAGameThatIsJustBeingSaved(t *testing.T) {
	saving, release := make(chan struct{}), make(chan struct{})
	lifecycle := &fakeLifecycle{onStartGame: func(int) error { close(saving); <-release; return nil }}
	manager := NewRoomManager(savedAnyway{lifecycle})
	host := guest("Host")
	room := openRoom(t, manager, "SAVING", host)
	join(t, room, host)
	join(t, room, guest("Other"))
	started := make(chan error, 1)
	go func() { started <- startGame(room, host) }()
	<-saving

	finished := make(chan error, 1)
	go func() { finished <- manager.Shutdown(context.Background()) }()
	<-room.ctx.Done()
	select {
	case <-finished:
		t.Fatal("shutdown did not wait for the game to be saved")
	case <-time.After(50 * time.Millisecond):
	}
	close(release)
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
	if err := <-started; !errors.Is(err, ErrRoomClosed) {
		t.Fatalf("expected ErrRoomClosed, got %v", err)
	}
	if !lifecycle.read(func() bool { return len(lifecycle.abandoned) > 0 }) {
		t.Fatal("the new game was not abandoned before shutdown finished")
	}
}

// savedAnyway completes a save whose context was canceled too late.
type savedAnyway struct{ *fakeLifecycle }

func (s savedAnyway) StartGame(ctx context.Context, request GamePersistenceRequest) (*GamePersistenceResult, error) {
	return s.fakeLifecycle.StartGame(context.WithoutCancel(ctx), request)
}

func TestShutdownKeepsItsDeadlineWhenTheDatabaseHangs(t *testing.T) {
	manager := NewRoomManager(hangingLifecycle{&fakeLifecycle{}})
	manager.SetRoomLimits(100, 100)
	host := guest("Host")
	for i := range 30 {
		room := openRoom(t, manager, fmt.Sprintf("HANG%d", i), host)
		gameID := host.ID()
		room.savedGameID.Store(&gameID)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	finished := make(chan struct{})
	go func() { _ = manager.Shutdown(ctx); close(finished) }()
	select {
	case <-finished:
	case <-time.After(2 * time.Second):
		t.Fatal("shutdown did not end")
	}
	for _, room := range manager.rooms {
		<-room.done
	}
}

type hangingLifecycle struct{ GameLifecycle }

func (hangingLifecycle) AbandonGame(ctx context.Context, _ GameAbandonRequest) error {
	<-ctx.Done()
	return ctx.Err()
}
