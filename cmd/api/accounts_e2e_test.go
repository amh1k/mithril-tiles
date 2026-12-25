package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"mithrilTiles.abdulmoiz.net/internal/data"
)

const testPassword = "correct horse battery staple"

type accountResponse struct {
	User  data.User  `json:"user"`
	Token data.Token `json:"authentication_token"`
	Error any        `json:"error"`
}

// call sends a request and requires the given status.
func call(t *testing.T, serverURL, method, path, token string, body any, wantStatus int) accountResponse {
	t.Helper()
	response := userRequest(t, serverURL, method, path, token, body)
	defer response.Body.Close()
	var result accountResponse
	if response.StatusCode != http.StatusNoContent {
		if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
	}
	if response.StatusCode != wantStatus {
		t.Fatalf("%s %s: got %d, want %d (%v)", method, path, response.StatusCode, wantStatus, result.Error)
	}
	return result
}

func registration(handle, email string) map[string]string {
	return map[string]string{
		"display_name": "Test Player",
		"handle":       handle,
		"email":        email,
		"password":     testPassword,
	}
}

func credentials(email, password string) map[string]string {
	return map[string]string{"email": email, "password": password}
}

func TestIdentityIgnoresCase(t *testing.T) {
	_, server := NewTestApplicationE2E(t)
	const register, login = "/v1/users/register", "/v1/users/login"

	created := call(t, server.URL, http.MethodPost, register, "", registration("Alice", " Alice@Example.com "), http.StatusCreated)
	if created.User.Email != "alice@example.com" {
		t.Fatalf("stored email %q", created.User.Email)
	}
	call(t, server.URL, http.MethodPost, register, "", registration("other", "ALICE@example.com"), http.StatusUnprocessableEntity)
	call(t, server.URL, http.MethodPost, register, "", registration("aLICE", "other@example.com"), http.StatusUnprocessableEntity)
	for _, email := range []string{"alice@example.com", "ALICE@EXAMPLE.COM", " alice@example.com "} {
		got := call(t, server.URL, http.MethodPost, login, "", credentials(email, testPassword), http.StatusCreated)
		if got.User.ID != created.User.ID {
			t.Fatalf("login as %q returned another account", email)
		}
	}
}

func TestIdentityWithLegacyDuplicates(t *testing.T) {
	app, server := NewTestApplicationE2E(t)
	// The state that migration 9 leaves when duplicates already exist.
	execSQL(t, app, `DROP INDEX users_email_lower_key`)
	execSQL(t, app, `DROP INDEX users_handle_lower_key`)
	var password data.Password
	if err := password.Set(testPassword); err != nil {
		t.Fatal(err)
	}
	const insert = `
		INSERT INTO users (display_name, handle, email, password, created_at)
		VALUES ('Legacy', $1, $2, $3, now() - $4 * interval '1 day')`
	execSQL(t, app, insert, "Bob", "Bob@example.com", password.Hash, 1)
	execSQL(t, app, insert, "bob", "bob@example.com", password.Hash, 2)

	for typed, want := range map[string]string{
		"Bob@example.com": "Bob@example.com",
		"bob@example.com": "bob@example.com",
		"BOB@example.com": "bob@example.com", // no exact match: oldest account
	} {
		got := call(t, server.URL, http.MethodPost, "/v1/users/login", "", credentials(typed, testPassword), http.StatusCreated)
		if got.User.Email != want {
			t.Errorf("login as %q returned %q, want %q", typed, got.User.Email, want)
		}
	}

	// Without unique indexes, simultaneous claims must still not both succeed.
	var wg sync.WaitGroup
	created := make(chan int, 4)
	for _, handle := range []string{"carol", "CAROL", "Carol", "cArol"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			user := &data.User{DisplayName: "Carol", Handle: handle, Email: handle + "@example.com"}
			user.Password.Hash = password.Hash
			if app.models.Users.Insert(user) == nil {
				created <- 1
			}
		}()
	}
	wg.Wait()
	if len(created) != 1 {
		t.Fatalf("%d accounts share one identity", len(created))
	}
}

func TestSignUpIsAtomic(t *testing.T) {
	app, server := NewTestApplicationE2E(t)
	execSQL(t, app, `ALTER TABLE tokens ADD CONSTRAINT refuse_tokens CHECK (false)`)

	call(t, server.URL, http.MethodPost, "/v1/users/register", "", registration("alice", "alice@example.com"), http.StatusInternalServerError)
	call(t, server.URL, http.MethodPost, "/v1/guest-sessions", "", map[string]string{"display_name": "Guest"}, http.StatusInternalServerError)

	var stored int
	err := app.models.Users.DB.QueryRow(
		context.Background(),
		`SELECT (SELECT count(*) FROM users) + (SELECT count(*) FROM guest_sessions)`,
	).Scan(&stored)
	if err != nil {
		t.Fatal(err)
	}
	if stored != 0 {
		t.Fatalf("%d identities were kept without a token", stored)
	}
}

func TestLogin(t *testing.T) {
	app, server := NewTestApplicationE2E(t)
	const login = "/v1/users/login"
	call(t, server.URL, http.MethodPost, "/v1/users/register", "", registration("alice", "alice@example.com"), http.StatusCreated)

	t.Run("unknown account costs a password check", func(t *testing.T) {
		var password data.Password
		if err := password.Set(testPassword); err != nil {
			t.Fatal(err)
		}
		check := time.Hour
		for range 3 {
			start := time.Now()
			password.Matches("wrong password")
			check = min(check, time.Since(start))
		}
		start := time.Now()
		call(t, server.URL, http.MethodPost, login, "", credentials("nobody@example.com", "wrong password"), http.StatusUnauthorized)
		if elapsed := time.Since(start); elapsed < check/2 {
			t.Fatalf("answered in %s, a password check takes %s", elapsed, check)
		}
	})

	t.Run("control characters", func(t *testing.T) {
		call(t, server.URL, http.MethodPost, login, "", credentials("al\x00ice@example.com", testPassword), http.StatusUnauthorized)
	})

	t.Run("inactive account", func(t *testing.T) {
		execSQL(t, app, `UPDATE users SET account_status = 'suspended'`)
		defer execSQL(t, app, `UPDATE users SET account_status = 'active'`)
		call(t, server.URL, http.MethodPost, login, "", credentials("alice@example.com", "wrong password"), http.StatusUnauthorized)
		call(t, server.URL, http.MethodPost, login, "", credentials("alice@example.com", testPassword), http.StatusForbidden)
	})

	t.Run("password changed during login", func(t *testing.T) {
		user, err := app.models.Users.GetByEmail("alice@example.com")
		if err != nil {
			t.Fatal(err)
		}
		user.Password.Hash = []byte("an older hash")
		if _, err := app.models.Tokens.NewForLogin(user, time.Hour); !errors.Is(err, data.ErrRecordNotFound) {
			t.Fatalf("expected no token, got %v", err)
		}
	})

	t.Run("attempts are limited per address and account", func(t *testing.T) {
		const secret = "0123456789abcdef0123456789abcdef"
		app.config.limiter.enabled = true
		app.config.limiter.bffSharedSecret = secret
		app.requestLimiter = newClientRateLimiter(1000, 1000)
		app.passwordLimiter = newClientRateLimiter(0.0001, 2)
		app.accountPasswordLimiter = newClientRateLimiter(0.0001, 5)
		handler := app.routes()
		loginFrom := func(address, email, password string, want int) {
			t.Helper()
			body, err := json.Marshal(credentials(email, password))
			if err != nil {
				t.Fatal(err)
			}
			request := httptest.NewRequest(http.MethodPost, login, bytes.NewReader(body))
			request.Header.Set(bffSecretHeader, secret)
			request.Header.Set(bffClientIPHeader, address)
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)
			if response.Code != want {
				t.Fatalf("login as %s from %s: got %d, want %d", email, address, response.Code, want)
			}
		}
		const attacker, owner = "198.51.100.1", "203.0.113.1"

		// An email without an account must behave in the same way.
		for email, correct := range map[string]int{
			"alice@example.com":  http.StatusCreated,
			"nobody@example.com": http.StatusUnauthorized,
		} {
			loginFrom(attacker, email, "wrong password", http.StatusUnauthorized)
			loginFrom(attacker, strings.ToUpper(email), "wrong password", http.StatusUnauthorized)
			for range 6 { // more than the account accepts, if these counted
				loginFrom(attacker, email, testPassword, http.StatusTooManyRequests)
			}
			loginFrom(owner, email, testPassword, correct)

			// The account has accepted 3 of 5 attempts.
			loginFrom("198.51.100.2", email, "wrong password", http.StatusUnauthorized)
			loginFrom("198.51.100.3", email, "wrong password", http.StatusUnauthorized)
			loginFrom("198.51.100.4", email, testPassword, http.StatusTooManyRequests)
		}
	})

	t.Run("a correct password clears the failures of the address", func(t *testing.T) {
		app.passwordLimiter = newClientRateLimiter(0.0001, 2)
		app.accountPasswordLimiter = newClientRateLimiter(0.0001, 100)
		limited := httptest.NewServer(app.routes())
		defer limited.Close()
		for range 2 {
			call(t, limited.URL, http.MethodPost, login, "", credentials("alice@example.com", "wrong password"), http.StatusUnauthorized)
			call(t, limited.URL, http.MethodPost, login, "", credentials("alice@example.com", testPassword), http.StatusCreated)
		}
	})
}

// With the real numbers, an address that never stops trying must leave the
// account open to others.
func TestOneAddressCannotExhaustAnAccount(t *testing.T) {
	now := time.Unix(1_000, 0)
	address := newClientRateLimiter(passwordLimiterRPS, passwordLimiterMaxFailed)
	account := newClientRateLimiter(accountPasswordLimiterRPS, accountPasswordLimiterBurst)
	address.now = func() time.Time { return now }
	account.now = address.now

	for range 24 * 60 * 6 { // a day, every 10 seconds
		now = now.Add(10 * time.Second)
		if allowed, _ := address.allow("attacker"); !allowed {
			continue
		}
		if allowed, _ := account.allow("account"); !allowed {
			t.Fatal("one address used up the attempts of the account")
		}
	}
	if allowed, _ := account.allow("account"); !allowed {
		t.Fatal("the owner is locked out")
	}
}

func TestUpdateAccount(t *testing.T) {
	app, server := NewTestApplicationE2E(t)
	const update = "/v1/users/update"
	created := call(t, server.URL, http.MethodPost, "/v1/users/register", "", registration("alice", "alice@example.com"), http.StatusCreated)
	token := created.Token.Plaintext
	userID := created.User.ID

	t.Run("email and password need the current password", func(t *testing.T) {
		for _, body := range []map[string]string{
			{"email": "new@example.com"},
			{"email": "new@example.com", "current_password": "wrong password"},
			{"password": "another password"},
			{"password": "another password", "current_password": "wrong password"},
		} {
			call(t, server.URL, http.MethodPatch, update, token, body, http.StatusUnprocessableEntity)
		}
		call(t, server.URL, http.MethodPatch, update, token, map[string]string{
			"email": "New@example.com", "current_password": testPassword,
		}, http.StatusOK)
		got := call(t, server.URL, http.MethodPatch, update, token, map[string]string{
			"email": "new@example.com", "display_name": "Renamed",
		}, http.StatusOK)
		if got.User.Email != "new@example.com" || got.User.DisplayName != "Renamed" || got.Token.Plaintext != "" {
			t.Fatalf("unexpected response %+v", got)
		}
	})

	t.Run("older values do not block other changes", func(t *testing.T) {
		execSQL(t, app, `UPDATE users SET handle = 'old handle!', display_name = 'system' WHERE id = $1`, userID)
		call(t, server.URL, http.MethodPatch, update, token, map[string]string{
			"handle": "old handle!", "display_name": "system", "avatar_url": "https://example.com/a.png",
		}, http.StatusOK)
		call(t, server.URL, http.MethodPatch, update, token, map[string]string{"handle": "new handle!"}, http.StatusUnprocessableEntity)
		call(t, server.URL, http.MethodPatch, update, token, map[string]string{"avatar_url": "javascript:alert(1)"}, http.StatusUnprocessableEntity)
	})

	t.Run("columns are independent", func(t *testing.T) {
		before, err := app.models.Users.Get(userID)
		if err != nil {
			t.Fatal(err)
		}
		if err := app.models.Users.UpdateAvatar(context.Background(), userID, "https://example.com/b.png"); err != nil {
			t.Fatal(err)
		}
		name := "Second Name"
		after, _, err := app.models.Users.Update(userID, data.UserChanges{DisplayName: &name}, nil, time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		if after.AvatarURL != "https://example.com/b.png" || after.Handle != before.Handle ||
			string(after.Password.Hash) != string(before.Password.Hash) {
			t.Fatalf("an unrelated column changed: %+v", after)
		}
		stale := data.Password{Hash: []byte("an older hash")}
		if _, _, err := app.models.Users.Update(userID, data.UserChanges{DisplayName: &name}, &stale, time.Hour); !errors.Is(err, data.ErrEditConflict) {
			t.Fatalf("expected an edit conflict, got %v", err)
		}
	})

	t.Run("a new password signs out everywhere else", func(t *testing.T) {
		other := call(t, server.URL, http.MethodPost, "/v1/users/login", "", credentials("new@example.com", testPassword), http.StatusCreated)
		user, err := app.models.Users.Get(userID)
		if err != nil {
			t.Fatal(err)
		}
		ticket, err := app.models.WebSocketTickets.Issue(context.Background(), data.NewUserPrincipal(user), "ROOM1", time.Minute)
		if err != nil {
			t.Fatal(err)
		}

		changed := call(t, server.URL, http.MethodPatch, update, token, map[string]string{
			"password": "another password", "current_password": testPassword,
		}, http.StatusOK)
		call(t, server.URL, http.MethodGet, "/v1/session", token, nil, http.StatusUnauthorized)
		call(t, server.URL, http.MethodGet, "/v1/session", other.Token.Plaintext, nil, http.StatusUnauthorized)
		call(t, server.URL, http.MethodGet, "/v1/session", changed.Token.Plaintext, nil, http.StatusOK)
		if _, err := app.models.WebSocketTickets.Consume(context.Background(), ticket.Plaintext, "ROOM1"); !errors.Is(err, data.ErrRecordNotFound) {
			t.Fatalf("expected the ticket to be revoked, got %v", err)
		}
		call(t, server.URL, http.MethodPost, "/v1/users/login", "", credentials("new@example.com", testPassword), http.StatusUnauthorized)
		call(t, server.URL, http.MethodPost, "/v1/users/login", "", credentials("new@example.com", "another password"), http.StatusCreated)
	})
}

func TestDeleteAccount(t *testing.T) {
	app, server := NewTestApplicationE2E(t)
	ctx := context.Background()
	const remove = "/v1/users/delete"
	wordPack, words := insertWordPack(t, app, "deletion-pack", true, "castle")

	// The second round reuses the email and handle, with a played game.
	for _, played := range []bool{false, true} {
		created := call(t, server.URL, http.MethodPost, "/v1/users/register", "", registration("alice", "alice@example.com"), http.StatusCreated)
		token := created.Token.Plaintext
		user, err := app.models.Users.Get(created.User.ID)
		if err != nil {
			t.Fatal(err)
		}
		if played {
			insertPlayedGame(t, app, wordPack.ID, words[0].ID, data.NewUserPrincipal(user))
		}
		if _, err := app.models.WebSocketTickets.Issue(ctx, data.NewUserPrincipal(user), "ROOM1", time.Minute); err != nil {
			t.Fatal(err)
		}

		call(t, server.URL, http.MethodDelete, remove, token, nil, http.StatusUnprocessableEntity)
		call(t, server.URL, http.MethodDelete, remove, token, map[string]string{"current_password": "wrong password"}, http.StatusUnprocessableEntity)
		call(t, server.URL, http.MethodDelete, remove, token, map[string]string{"current_password": testPassword}, http.StatusOK)

		call(t, server.URL, http.MethodGet, "/v1/session", token, nil, http.StatusUnauthorized)
		call(t, server.URL, http.MethodPost, "/v1/users/login", "", credentials("alice@example.com", testPassword), http.StatusUnauthorized)

		deleted, err := app.models.Users.Get(user.ID)
		if err != nil {
			t.Fatalf("read the deleted account: %v", err)
		}
		if deleted.AccountStatus != data.AccountStatusDeleted || deleted.Email != "" || deleted.Handle != "" ||
			deleted.AvatarURL != "" || deleted.DisplayName != data.DeletedDisplayName {
			t.Fatalf("personal data left: %+v", deleted)
		}
		var left int
		err = app.models.Users.DB.QueryRow(ctx, `
			SELECT (SELECT count(*) FROM tokens WHERE user_id = $1)
				+ (SELECT count(*) FROM websocket_tickets WHERE user_id = $1)
				+ (SELECT count(*) FROM game_participants
					WHERE user_id = $1 AND display_name_snapshot <> $2)`,
			user.ID, data.DeletedDisplayName,
		).Scan(&left)
		if err != nil {
			t.Fatal(err)
		}
		if left != 0 {
			t.Fatalf("%d rows still give access or show the name", left)
		}
	}
}
