package realtime

import (
	"context"
	"log/slog"
	"runtime/debug"
	"time"
)

// goSafe runs fn in a goroutine whose panic ends this room only, not the server.
func (r *Room) goSafe(task string, fn func()) {
	go func() {
		defer r.recoverPanic(task)
		fn()
	}()
}

// afterSafe is time.AfterFunc with the same panic protection as goSafe.
func (r *Room) afterSafe(delay time.Duration, task string, fn func()) *time.Timer {
	return time.AfterFunc(delay, func() {
		defer r.recoverPanic(task)
		fn()
	})
}

// recoverPanic must be deferred directly. The panicking code may still hold
// r.mu, so nothing here may take that lock.
func (r *Room) recoverPanic(task string) {
	recovered := recover()
	if recovered == nil {
		return
	}
	slog.Error(
		"room task panicked; closing room",
		"room_code", r.roomCode,
		"task", task,
		"panic", recovered,
		"stack", string(debug.Stack()),
	)
	r.close()
	if r.deleteRoom != nil {
		r.deleteRoom(r.roomCode)
	}
	go func() {
		defer func() { _ = recover() }()
		ctx, cancel := context.WithTimeout(context.Background(), r.settings.StartTimeout)
		defer cancel()
		r.abandonSavedGame(ctx)
	}()
}
