package main

import (
	"context"
	"net"
	"os"
	"syscall"
	"testing"
	"time"

	"mithrilTiles.abdulmoiz.net/internal/data"
)

func TestMaintenance(t *testing.T) {
	app, _ := NewTestApplicationE2E(t)
	ctx := context.Background()
	newGuest := func(name string, days int) *data.Principal {
		t.Helper()
		guest, err := app.models.GuestSessions.Insert(&data.GuestSession{DisplayName: name})
		if err != nil {
			t.Fatal(err)
		}
		execSQL(t, app, `UPDATE guest_sessions SET created_at = now() - $2 * interval '1 day' WHERE id = $1`, guest.ID, days)
		return data.NewGuestPrincipal(guest)
	}
	newToken := func(guest *data.Principal, ttl time.Duration) {
		t.Helper()
		if _, err := app.models.Tokens.NewForGuest(guest.ID(), ttl); err != nil {
			t.Fatal(err)
		}
	}
	newTicket := func(guest *data.Principal, age time.Duration) {
		t.Helper()
		execSQL(t, app, `
			INSERT INTO websocket_tickets (hash, guest_session_id, room_code, created_at, expires_at)
			VALUES (sha256(random()::text::bytea), $1, 'ROOM1', now() - $2::interval, now() - $2::interval + interval '30 seconds')`,
			guest.ID(), age,
		)
	}

	for range 5 { // several batches
		newToken(newGuest("expired", 30), -time.Hour)
	}
	newToken(newGuest("signed in", 30), time.Hour)
	newTicket(newGuest("ticket", 30), 0)
	newGuest("recent", 1)
	played := newGuest("played", 30)
	newToken(played, -time.Hour)
	newTicket(played, time.Hour)

	user, _ := newTestUser(t, app, "alice")
	wordPack, words := insertWordPack(t, app, "maintenance-pack", true, "castle")
	insertPlayedGame(t, app, wordPack.ID, words[0].ID, played, data.NewUserPrincipal(user))
	execSQL(t, app, `UPDATE users SET account_status = 'deleted' WHERE id = $1`, user.ID)

	// A game that a stopped server left behind.
	execSQL(t, app, `UPDATE games SET status = 'started', ended_at = NULL, started_at = now() - interval '16 minutes'`)

	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	app.runMaintenance(cancelled, 2)
	query := func(sql string) string {
		t.Helper()
		var result string
		if err := app.models.Users.DB.QueryRow(ctx, sql).Scan(&result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	if got := query(`SELECT count(*)::text FROM guest_sessions`); got != "9" {
		t.Fatalf("a cancelled run left %s guests", got)
	}

	if got := query(`SELECT status FROM games`); got != "started" {
		t.Fatalf("a cancelled run left the game %s", got)
	}

	app.runMaintenance(ctx, 2)
	for sql, want := range map[string]string{
		`SELECT status FROM games`: "abandoned",
		`SELECT string_agg(display_name, ',' ORDER BY display_name) FROM guest_sessions`:                      "played,recent,signed in,ticket",
		`SELECT count(*)::text FROM tokens WHERE guest_session_id IS NOT NULL`:                                "1",
		`SELECT count(*)::text FROM websocket_tickets`:                                                        "1",
		`SELECT string_agg(display_name_snapshot, ',' ORDER BY display_name_snapshot) FROM game_participants`: "Deleted player,played",
	} {
		if got := query(sql); got != want {
			t.Errorf("%s: got %q, want %q", sql, got, want)
		}
	}
}

func TestServerStopsMaintenanceBeforeItReturns(t *testing.T) {
	app, _ := NewTestApplicationE2E(t)
	closed, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	closed.Close()
	open, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	quit := make(chan os.Signal, 1)
	quit <- syscall.SIGTERM

	// The first server fails at once, the second one is asked to stop.
	for name, listener := range map[string]net.Listener{"failure": closed, "signal": open} {
		signals := quit
		if name == "failure" {
			signals = nil
		}
		returned := make(chan error, 1)
		go func() { returned <- app.serveUntil(listener, signals) }()
		select {
		case err := <-returned:
			if (err != nil) != (name == "failure") {
				t.Errorf("%s: got error %v", name, err)
			}
		case <-time.After(shutdownTimeout + time.Second):
			t.Fatalf("%s: maintenance still runs", name)
		}
	}
}
