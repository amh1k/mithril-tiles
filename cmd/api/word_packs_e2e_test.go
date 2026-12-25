package main

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

// newTestUser stores a user without a usable password and signs them in.
func newTestUser(t *testing.T, app *application, handle string) (*data.User, string) {
	t.Helper()
	user := &data.User{DisplayName: handle, Handle: handle, Email: handle + "@example.com"}
	user.Password.Hash = []byte("unused")
	if err := app.models.Users.Insert(user); err != nil {
		t.Fatal(err)
	}
	token, err := app.models.Tokens.New(user.ID, time.Hour, data.ScopeAuthentication)
	if err != nil {
		t.Fatal(err)
	}
	return user, token.Plaintext
}

func execSQL(t *testing.T, app *application, query string, args ...any) {
	t.Helper()
	if _, err := app.models.Users.DB.Exec(context.Background(), query, args...); err != nil {
		t.Fatal(err)
	}
}

// insertPlayedGame stores a finished one-round game, hosted by the first player.
func insertPlayedGame(t *testing.T, app *application, wordPackID, wordID uuid.UUID, players ...*data.Principal) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	tx, err := app.models.BeginTransaction(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}

	gameID, hostID := uuid.New(), uuid.New()
	exec(`
		INSERT INTO games (id, room_code, host_participant_id, word_pack_id, status, ended_at)
		VALUES ($1, 'PLAYED', $2, $3, 'completed', now())`,
		gameID, hostID, wordPackID,
	)
	for i, player := range players {
		participantID := uuid.New()
		if i == 0 {
			participantID = hostID
		}
		var userID, guestID *uuid.UUID
		id := player.ID()
		if player.IsUser() {
			userID = &id
		} else {
			guestID = &id
		}
		exec(`
			INSERT INTO game_participants (
				id, game_id, user_id, guest_session_id, display_name_snapshot, participant_type, is_host
			)
			VALUES ($1, $2, $3, $4, $5, $6, $7)`,
			participantID, gameID, userID, guestID, player.DisplayName(), string(player.Type), i == 0,
		)
	}
	exec(`
		INSERT INTO game_rounds (
			game_id, round_number, drawer_participant_id, word_id, word_text_snapshot,
			status, duration_seconds, started_at, ended_at
		)
		VALUES ($1, 1, $2, $3, 'castle', 'completed', 60, now(), now())`,
		gameID, hostID, wordID,
	)
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	return gameID
}

func insertWordPack(t *testing.T, app *application, slug string, active bool, words ...string) (*data.WordPack, []*data.Word) {
	t.Helper()
	wordPack := &data.WordPack{Name: slug, Slug: slug, IsActive: active}
	if err := app.models.WordPacks.Insert(wordPack); err != nil {
		t.Fatal(err)
	}
	var stored []*data.Word
	for _, text := range words {
		word := &data.Word{WordPackID: wordPack.ID, Text: text, Difficulty: "easy"}
		if err := app.models.Words.Insert(word); err != nil {
			t.Fatal(err)
		}
		stored = append(stored, word)
	}
	return wordPack, stored
}

func TestWordPackListing(t *testing.T) {
	app, server := NewTestApplicationE2E(t)
	execSQL(t, app, `DELETE FROM word_packs`)
	_, playerToken := newTestUser(t, app, "player")
	admin, adminToken := newTestUser(t, app, "admin")
	execSQL(t, app, `UPDATE users SET role = 'admin' WHERE id = $1`, admin.ID)

	list := func(token string) map[string]float64 {
		t.Helper()
		response := userRequest(t, server.URL, http.MethodGet, "/v1/word-packs-getall", token, nil)
		defer response.Body.Close()
		var body map[string][]map[string]any
		if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["word-packs"] == nil {
			t.Fatal("expected a list, got null")
		}
		counts := map[string]float64{}
		for _, wordPack := range body["word-packs"] {
			counts[wordPack["slug"].(string)] = wordPack["word_count"].(float64)
		}
		return counts
	}
	if got := list(playerToken); len(got) != 0 {
		t.Fatalf("expected no packs, got %v", got)
	}

	insertWordPack(t, app, "active-pack", true, "castle", "bridge")
	hidden, _ := insertWordPack(t, app, "hidden-pack", false)

	if got := list(playerToken); len(got) != 1 || got["active-pack"] != 2 {
		t.Fatalf("player sees %v", got)
	}
	if got := list(adminToken); len(got) != 2 {
		t.Fatalf("admin sees %v", got)
	}

	for token, want := range map[string]int{
		playerToken: http.StatusNotFound,
		adminToken:  http.StatusOK,
	} {
		response := userRequest(t, server.URL, http.MethodGet, "/v1/word-packs/"+hidden.ID.String(), token, nil)
		response.Body.Close()
		if response.StatusCode != want {
			t.Fatalf("inactive pack: got %d, want %d", response.StatusCode, want)
		}
	}
}

func TestDeletingPlayedContentIsAConflict(t *testing.T) {
	app, server := NewTestApplicationE2E(t)
	admin, token := newTestUser(t, app, "admin")
	execSQL(t, app, `UPDATE users SET role = 'admin' WHERE id = $1`, admin.ID)
	used, usedWords := insertWordPack(t, app, "used-pack", true, "castle")
	unused, unusedWords := insertWordPack(t, app, "unused-pack", true, "bridge")
	insertPlayedGame(t, app, used.ID, usedWords[0].ID, data.NewUserPrincipal(admin))

	for _, step := range []struct {
		path string
		want int
	}{
		{"/v1/words/" + usedWords[0].ID.String(), http.StatusConflict},
		{"/v1/word-packs/" + used.ID.String(), http.StatusConflict},
		{"/v1/words/" + unusedWords[0].ID.String(), http.StatusOK},
		{"/v1/word-packs/" + unused.ID.String(), http.StatusOK},
	} {
		response := userRequest(t, server.URL, http.MethodDelete, step.path, token, nil)
		response.Body.Close()
		if response.StatusCode != step.want {
			t.Errorf("%s: got %d, want %d", step.path, response.StatusCode, step.want)
		}
	}
}
