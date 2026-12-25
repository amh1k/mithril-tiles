// Command make-admin gives an existing, active user the admin role. A fresh
// install has no admin, and the API cannot create one.
//
// Register the user in the app first. Then run, with DATABASE_URL set in the
// environment or in .env:
//
//	go run ./cmd/make-admin user@example.com
package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

func main() {
	if len(os.Args) != 2 || os.Args[1] == "" || os.Args[1][0] == '-' {
		fmt.Fprintln(os.Stderr, "usage: make-admin user@example.com")
		fmt.Fprintln(os.Stderr, "Gives an existing user the admin role. Needs DATABASE_URL.")
		os.Exit(2)
	}
	if err := run(os.Args[1]); err != nil {
		fmt.Fprintln(os.Stderr, "make-admin:", err)
		os.Exit(1)
	}
}

func run(email string) error {
	if err := godotenv.Load(); err != nil && !errors.Is(err, os.ErrNotExist) {
		return errors.New("cannot read .env")
	}
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		return errors.New("DATABASE_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer db.Close()

	user, err := data.NewModels(db).Users.PromoteToAdmin(ctx, email)
	switch {
	case errors.Is(err, data.ErrRecordNotFound):
		return errors.New("no active user has this email address; register it in the app first")
	case errors.Is(err, data.ErrAmbiguousEmail):
		return errors.New("several users have this email address in different letter case; give the exact spelling")
	case err != nil:
		return err
	}
	fmt.Printf("%s (%s) is now an admin\n", user.Email, user.ID)
	return nil
}
