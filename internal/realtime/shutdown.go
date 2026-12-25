package realtime

import (
	"context"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const maxParallelAbandons = 8

// Shutdown ends every room before the server stops. New rooms and joins are
// refused, saved games are marked abandoned, and players are asked to reconnect,
// which leads them to the next server. It returns when all connections are
// closed or ctx ends.
func (rm *RoomManager) Shutdown(ctx context.Context) error {
	rm.mu.Lock()
	rm.shuttingDown = true
	rooms := make([]*Room, 0, len(rm.rooms))
	for _, room := range rm.rooms {
		rooms = append(rooms, room)
	}
	rm.mu.Unlock()

	// A slow database must not use up the time needed to say goodbye.
	abandonCtx := ctx
	if deadline, ok := ctx.Deadline(); ok {
		var cancel context.CancelFunc
		abandonCtx, cancel = context.WithTimeout(ctx, time.Until(deadline)*2/3)
		defer cancel()
	}
	var tasks sync.WaitGroup
	slots := make(chan struct{}, maxParallelAbandons)
	for _, room := range rooms {
		room.restarting.Store(true)
		room.cancel() // the game goes no further, but connections stay open
	}
	for _, room := range rooms {
		slots <- struct{}{}
		tasks.Go(func() {
			defer func() { <-slots }()
			defer func() { _ = recover() }()
			room.abandonForShutdown(abandonCtx)
		})
	}
	tasks.Wait()

	for _, room := range rooms {
		room.close()
	}
	for _, room := range rooms {
		if err := room.waitForConnections(ctx); err != nil {
			return err
		}
	}
	return nil
}

// abandonForShutdown takes no lock, because a room that panicked may hold it.
func (r *Room) abandonForShutdown(ctx context.Context) {
	if saving := r.savingStart.Load(); saving != nil {
		select {
		case <-*saving: // from now on the saved game is known
		case <-ctx.Done():
		}
	}
	if ctx.Err() == nil {
		r.abandonSavedGame(ctx)
	}
}

func (r *Room) waitForConnections(ctx context.Context) error {
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for r.connections.Load() > 0 {
		select {
		case <-ticker.C:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}

// closeStatus tells players why their room closed.
func (r *Room) closeStatus() (websocket.StatusCode, string) {
	if r.restarting.Load() {
		return websocket.StatusServiceRestart, "service restart"
	}
	return closeRoomClosed, "room closed"
}
