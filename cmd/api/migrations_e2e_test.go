package main

import (
	"context"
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
