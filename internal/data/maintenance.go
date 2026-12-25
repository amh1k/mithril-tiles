package data

import (
	"context"
	"fmt"
	"time"
)

const (
	// expiryMargin covers clock differences between servers and the database.
	expiryMargin = 5 * time.Minute
	// unusedGuestAge is well above the lifetime of a guest token, because a
	// guest can stay connected after the token has expired.
	unusedGuestAge = 7 * 24 * time.Hour
)

// CleanupTask removes one kind of data that nobody can use any more. Run
// handles at most limit rows and returns how many it handled. SKIP LOCKED lets
// several servers clean up at the same time.
type CleanupTask struct {
	Name string
	Run  func(ctx context.Context, limit int) (int64, error)
}

func (m Models) CleanupTasks() []CleanupTask {
	task := func(name, query string, args ...any) CleanupTask {
		return CleanupTask{Name: name, Run: func(ctx context.Context, limit int) (int64, error) {
			result, err := m.db.Exec(ctx, query, append([]any{limit}, args...)...)
			if err != nil {
				return 0, fmt.Errorf("clean up %s: %w", name, err)
			}
			return result.RowsAffected(), nil
		}}
	}
	return []CleanupTask{
		task("expired tokens", `
			DELETE FROM tokens WHERE hash IN (
				SELECT hash FROM tokens
				WHERE expiry < now() - $2::interval
				LIMIT $1 FOR UPDATE SKIP LOCKED
			)`, expiryMargin),
		task("expired websocket tickets", `
			DELETE FROM websocket_tickets WHERE hash IN (
				SELECT hash FROM websocket_tickets
				WHERE expires_at < now() - $2::interval
				LIMIT $1 FOR UPDATE SKIP LOCKED
			)`, expiryMargin),
		// Guests who played stay, because game history refers to them.
		task("unused guest sessions", `
			DELETE FROM guest_sessions WHERE id IN (
				SELECT id FROM guest_sessions AS guest
				WHERE guest.created_at < now() - $2::interval
					AND NOT EXISTS (SELECT 1 FROM tokens WHERE guest_session_id = guest.id)
					AND NOT EXISTS (SELECT 1 FROM websocket_tickets WHERE guest_session_id = guest.id)
					AND NOT EXISTS (SELECT 1 FROM game_participants WHERE guest_session_id = guest.id)
				LIMIT $1 FOR UPDATE SKIP LOCKED
			)`, unusedGuestAge),
		// Someone who deletes their account while connected to a room can still
		// appear in that room's next game under the old name.
		task("names of deleted accounts", `
			UPDATE game_participants SET display_name_snapshot = $2 WHERE id IN (
				SELECT participant.id FROM game_participants AS participant
				INNER JOIN users ON users.id = participant.user_id
				WHERE users.account_status = 'deleted'
					AND participant.display_name_snapshot <> $2
				LIMIT $1 FOR UPDATE OF participant SKIP LOCKED
			)`, DeletedDisplayName),
	}
}
