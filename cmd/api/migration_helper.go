package main

import (
	"errors"
	"fmt"
	"log"
	"net/url"

	"github.com/golang-migrate/migrate/v4"

	_ "github.com/golang-migrate/migrate/v4/database/postgres"
	_ "github.com/golang-migrate/migrate/v4/source/file"
)

const migrationsSource = "file://migrations"

func runMigrations(source, dsn string) (err error) {
	m, err := migrate.New(source, dsn)
	if err != nil {
		// A URL error repeats the whole DSN, including the password.
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			return fmt.Errorf("open migrations: invalid database URL: %w", urlErr.Err)
		}
		return fmt.Errorf("open migrations: %w", err)
	}
	defer func() {
		sourceErr, databaseErr := m.Close()
		if err == nil {
			err = errors.Join(sourceErr, databaseErr)
		}
	}()

	err = m.Up()
	var dirty migrate.ErrDirty
	switch {
	case errors.As(err, &dirty):
		return fmt.Errorf(
			"migration %d failed earlier and left the database marked dirty; repair the schema, then set the version by hand: %w",
			dirty.Version,
			err,
		)
	case err != nil && !errors.Is(err, migrate.ErrNoChange):
		return fmt.Errorf("apply migrations: %w", err)
	}

	log.Println("migrations applied successfully")
	return nil
}
