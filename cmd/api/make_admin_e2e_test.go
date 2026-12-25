package main

import (
	"context"
	"errors"
	"testing"

	"mithrilTiles.abdulmoiz.net/internal/data"
)

func TestPromoteToAdmin(t *testing.T) {
	app, _ := NewTestApplicationE2E(t)
	ctx := context.Background()
	alice, _ := newTestUser(t, app, "alice")
	bystander, _ := newTestUser(t, app, "bystander")
	inactive, _ := newTestUser(t, app, "inactive")
	execSQL(t, app, `UPDATE users SET account_status = 'suspended' WHERE id = $1`, inactive.ID)

	for _, email := range []string{"nobody@example.com", inactive.Email} {
		if _, err := app.models.Users.PromoteToAdmin(ctx, email); !errors.Is(err, data.ErrRecordNotFound) {
			t.Fatalf("%s: got %v", email, err)
		}
	}
	promoted, err := app.models.Users.PromoteToAdmin(ctx, " ALICE@example.com ")
	if err != nil {
		t.Fatal(err)
	}
	if promoted.ID != alice.ID || promoted.Role != data.UserRoleAdmin {
		t.Fatalf("unexpected user %+v", promoted)
	}
	if other, err := app.models.Users.Get(bystander.ID); err != nil || other.Role != data.UserRoleNormal {
		t.Fatalf("bystander has role %q, %v", other.Role, err)
	}

	execSQL(t, app, `DROP INDEX users_email_lower_key`)
	execSQL(t, app, `UPDATE users SET email = 'Alice@example.com' WHERE id = $1`, bystander.ID)
	if _, err := app.models.Users.PromoteToAdmin(ctx, "ALICE@example.com"); !errors.Is(err, data.ErrAmbiguousEmail) {
		t.Fatalf("ambiguous email: got %v", err)
	}
	if exact, err := app.models.Users.PromoteToAdmin(ctx, "Alice@example.com"); err != nil || exact.ID != bystander.ID {
		t.Fatalf("exact spelling: got %+v, %v", exact, err)
	}
}
