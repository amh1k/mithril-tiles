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
