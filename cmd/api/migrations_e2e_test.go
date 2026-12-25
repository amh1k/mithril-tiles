package main

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/golang-migrate/migrate/v4"
	"github.com/jackc/pgx/v5/pgxpool"
)

// newMigrationDatabase creates an empty database next to the test database.
func newMigrationDatabase(t *testing.T, app *application, name string) (*pgxpool.Pool, *migrate.Migrate, string) {
	t.Helper()
	ctx := context.Background()
	name = fmt.Sprintf("%s_%s", app.models.Users.DB.Config().ConnConfig.Database, name)
	if _, err := app.models.Users.DB.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}

	location, err := url.Parse(app.config.db.dsn)
	if err != nil {
		t.Fatal(err)
	}
	location.Path = "/" + name
	dsn := location.String()

	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	directory, err := filepath.Abs("../../migrations")
	if err != nil {
		t.Fatal(err)
	}
	migrator, err := migrate.New("file://"+directory, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		migrator.Close()
		db.Close()
		app.models.Users.DB.Exec(ctx, "DROP DATABASE "+name+" WITH (FORCE)")
	})
	return db, migrator, dsn
}

func identityIndexes(t *testing.T, db *pgxpool.Pool) string {
	t.Helper()
	var names string
	err := db.QueryRow(context.Background(), `
		SELECT COALESCE(string_agg(indexname, ',' ORDER BY indexname), '')
		FROM pg_indexes
		WHERE tablename = 'users' AND indexname LIKE '%\_lower\_%'`,
	).Scan(&names)
	if err != nil {
		t.Fatal(err)
	}
	return names
}

func TestIdentityMigration(t *testing.T) {
	app, _ := NewTestApplicationE2E(t)
	ctx := context.Background()
	const insertUser = `INSERT INTO users (display_name, handle, email, password) VALUES ('Player', $1, $2, 'x')`

	for _, test := range []struct {
		name       string
		duplicates bool
		want       string
	}{
		{"clean", false, "users_email_lower_key,users_handle_lower_key"},
		{"duplicates", true, "users_email_lower_idx,users_handle_lower_idx"},
	} {
		t.Run(test.name, func(t *testing.T) {
			db, migrator, _ := newMigrationDatabase(t, app, test.name)
			if err := migrator.Migrate(8); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(ctx, insertUser, "alice", "alice@example.com"); err != nil {
				t.Fatal(err)
			}
			if test.duplicates {
				if _, err := db.Exec(ctx, insertUser, "Alice", "Alice@example.com"); err != nil {
					t.Fatal(err)
				}
			}

			if err := migrator.Migrate(9); err != nil {
				t.Fatalf("migration must not fail: %v", err)
			}
			if got := identityIndexes(t, db); got != test.want {
				t.Fatalf("got indexes %q, want %q", got, test.want)
			}
			if _, err := db.Exec(ctx, insertUser, "ALICE", "other@example.com"); (err == nil) != test.duplicates {
				t.Fatalf("unexpected result for a duplicate handle: %v", err)
			}

			if err := migrator.Migrate(8); err != nil {
				t.Fatal(err)
			}
			if got := identityIndexes(t, db); got != "" {
				t.Fatalf("indexes left after the down migration: %q", got)
			}
		})
	}
}

func TestStarterPackMigration(t *testing.T) {
	app, _ := NewTestApplicationE2E(t)
	ctx := context.Background()
	count := func(db *pgxpool.Pool, query string) int {
		t.Helper()
		var n int
		if err := db.QueryRow(ctx, query).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	const packs = `SELECT count(*) FROM word_packs`

	db, migrator, _ := newMigrationDatabase(t, app, "fresh")
	if err := migrator.Up(); err != nil {
		t.Fatal(err)
	}
	const goodWords = `
		SELECT count(*) FROM words
		INNER JOIN word_packs ON word_packs.id = words.word_pack_id AND is_active
		WHERE text ~ '^[a-z]{4,}$'`
	if got := count(db, goodWords); got != 40 {
		t.Fatalf("expected 40 starter words, got %d", got)
	}
	if err := migrator.Migrate(9); err != nil {
		t.Fatal(err)
	}
	if got := count(db, packs); got != 0 {
		t.Fatalf("%d packs left after the down migration", got)
	}

	existing, migrator, _ := newMigrationDatabase(t, app, "existing")
	if err := migrator.Migrate(9); err != nil {
		t.Fatal(err)
	}
	if _, err := existing.Exec(ctx, `INSERT INTO word_packs (name, slug) VALUES ('Mine', 'starter-pack')`); err != nil {
		t.Fatal(err)
	}
	for _, version := range []uint{10, 9} {
		if err := migrator.Migrate(version); err != nil {
			t.Fatal(err)
		}
		if got := count(existing, packs); got != 1 {
			t.Fatalf("version %d: expected only the existing pack, got %d packs", version, got)
		}
	}
	if err := migrator.Migrate(10); err != nil {
		t.Fatal(err)
	}
}

func TestTiedRanksMigration(t *testing.T) {
	app, _ := NewTestApplicationE2E(t)
	ctx := context.Background()
	db, migrator, _ := newMigrationDatabase(t, app, "ties")
	if err := migrator.Migrate(11); err != nil {
		t.Fatal(err)
	}
	// Two games with ranks 1, 1, 3 and 1, 2, 2. Participant IDs rise within a game.
	if _, err := db.Exec(ctx, `
		INSERT INTO guest_sessions (id, display_name)
		SELECT ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'Guest' FROM generate_series(1, 3) AS n;

		BEGIN;
		INSERT INTO games (id, room_code, host_participant_id, word_pack_id, status, ended_at)
		SELECT ('10000000-0000-0000-0000-00000000000' || g)::uuid, 'GAME' || g,
			('20000000-0000-0000-0000-0000000000' || g || '1')::uuid, word_packs.id, 'completed', now()
		FROM generate_series(1, 2) AS g, word_packs;
		INSERT INTO game_participants (id, game_id, guest_session_id, display_name_snapshot, participant_type, is_host)
		SELECT ('20000000-0000-0000-0000-0000000000' || g || n)::uuid, ('10000000-0000-0000-0000-00000000000' || g)::uuid,
			('00000000-0000-0000-0000-00000000000' || n)::uuid, 'Guest', 'guest', n = 1
		FROM generate_series(1, 2) AS g, generate_series(1, 3) AS n;
		COMMIT;

		INSERT INTO game_final_scores (game_id, participant_id, final_score, final_rank)
		SELECT game_id, id, 0, (ARRAY[[1, 1, 3], [1, 2, 2]])[right(game_id::text, 1)::int][right(id::text, 1)::int]
		FROM game_participants ORDER BY id DESC`,
	); err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct {
		version uint
		want    string
		ties    bool // whether the schema accepts a new tie
	}{
		{11, "1,1,3,1,2,2", true},
		{10, "1,2,3,1,2,3", false},
		{11, "1,2,3,1,2,3", true},
	} {
		if err := migrator.Migrate(step.version); err != nil && !errors.Is(err, migrate.ErrNoChange) {
			t.Fatal(err)
		}
		var ranks string
		if err := db.QueryRow(ctx, `SELECT string_agg(final_rank::text, ',' ORDER BY participant_id) FROM game_final_scores`).Scan(&ranks); err != nil {
			t.Fatal(err)
		}
		if ranks != step.want {
			t.Fatalf("version %d: got ranks %s, want %s", step.version, ranks, step.want)
		}
		tx, err := db.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, `UPDATE game_final_scores SET final_rank = 1`); (err == nil) != step.ties {
			t.Fatalf("version %d: unexpected result for a tie: %v", step.version, err)
		}
		if err := tx.Rollback(ctx); err != nil {
			t.Fatal(err)
		}
	}
}

func TestRunMigrationsClosesItsConnections(t *testing.T) {
	app, _ := NewTestApplicationE2E(t)
	db, migrator, dsn := newMigrationDatabase(t, app, "startup")
	migrator.Close()
	directory, err := filepath.Abs("../../migrations")
	if err != nil {
		t.Fatal(err)
	}

	for range 3 { // later starts find nothing to do
		if err := runMigrations("file://"+directory, dsn); err != nil {
			t.Fatal(err)
		}
	}

	eventually(t, "migration connections to close", func() bool {
		var connections int
		err := db.QueryRow(context.Background(), `
			SELECT count(*) FROM pg_stat_activity
			WHERE datname = current_database() AND pid <> pg_backend_pid()`,
		).Scan(&connections)
		if err != nil {
			t.Fatal(err)
		}
		return connections == 0
	})
}

func TestRunMigrationsHidesTheDSN(t *testing.T) {
	err := runMigrations("file://../../migrations", "postgres://user:top-secret@host:bad port/db")
	if err == nil {
		t.Fatal("expected an error")
	}
	if strings.Contains(err.Error(), "top-secret") {
		t.Fatalf("error contains the password: %v", err)
	}
}

func eventually(t *testing.T, what string, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
