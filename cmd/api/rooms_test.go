package main

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
	"mithrilTiles.abdulmoiz.net/internal/realtime"
)

type roomFixture struct {
	app    *application
	server *httptest.Server
	host   string // tokens
	other  string
}

func (f *roomFixture) request(t *testing.T, method, path, token, body string) (int, string) {
	t.Helper()
	request, err := http.NewRequest(method, f.server.URL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer "+token)
	response, err := f.server.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	content, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response.StatusCode, string(content)
}

func (f *roomFixture) expect(t *testing.T, status int, method, path, token, body string) {
	t.Helper()
	got, content := f.request(t, method, path, token, body)
	if got != status {
		t.Fatalf("%s %s %s: got status %d, want %d: %s", method, path, body, got, status, content)
	}
	if !json.Valid([]byte(content)) {
		t.Fatalf("%s %s: response is not one JSON value: %s", method, path, content)
	}
}

func (f *roomFixture) join(t *testing.T, roomCode, token, name string) *realtime.TestPlayer {
	t.Helper()
	player := realtime.StartPlayer("ws"+strings.TrimPrefix(f.server.URL, "http")+"/v1/rooms/"+roomCode+"/ws", token)
	t.Cleanup(player.Cancel)
	waitForPlayerMessage(t, player, name+" joined the room")
	return player
}

func (f *roomFixture) addBot(t *testing.T, name string, active bool) string {
	t.Helper()
	profile := &data.BotProfile{Name: name, Difficulty: "easy", BehaviorStyle: "test", IsActive: active}
	if err := f.app.models.BotProfile.Insert(profile); err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf(`{"id":%q}`, profile.ID)
}

func TestRoomRequests(t *testing.T) {
	app, server := NewTestApplicationE2E(t)
	fixture := &roomFixture{app: app, server: server}
	for i, token := range []*string{&fixture.host, &fixture.other} {
		issued, err := GetAuthenticatedGuest(server, i+1)
		if err != nil {
			t.Fatal(err)
		}
		*token = *issued
	}
	pack := &data.WordPack{Name: "Empty", Slug: "empty", IsActive: true}
	if err := app.models.WordPacks.Insert(pack); err != nil {
		t.Fatal(err)
	}
	start := fmt.Sprintf(`{"word_pack_id":%q}`, pack.ID)
	bot, second := fixture.addBot(t, "Bot", true), fixture.addBot(t, "Second", true)

	t.Run("room codes are validated on every route", func(t *testing.T) {
		for _, code := range []string{"abcd", "ABC", "ABCDEFGHIJKLM", "ABC-D", "ABCD%0A"} {
			for route, method := range map[string]string{"/start": "POST", "/ws-ticket": "POST", "/bots": "POST", "/ws": "GET"} {
				fixture.expect(t, http.StatusUnprocessableEntity, method, "/v1/rooms/"+code+route, fixture.host, start)
			}
			fixture.expect(t, http.StatusUnprocessableEntity, "DELETE", "/v1/rooms/"+code+"/bots", fixture.host, bot)
		}
	})

	t.Run("requests do not create rooms", func(t *testing.T) {
		fixture.expect(t, http.StatusNotFound, "POST", "/v1/rooms/NOROOM/start", fixture.host, start)
		fixture.expect(t, http.StatusNotFound, "POST", "/v1/rooms/NOROOM/bots", fixture.host, bot)
		fixture.expect(t, http.StatusNotFound, "DELETE", "/v1/rooms/NOROOM/bots", fixture.host, bot)
		fixture.expect(t, http.StatusCreated, "POST", "/v1/rooms/NOROOM/ws-ticket", fixture.host, "")
		if _, err := app.roomManager.FindRoom("NOROOM"); err == nil {
			t.Fatal("a room was created without anybody joining")
		}
		if status, _ := fixture.request(t, "POST", "/v1/rooms/NOROOM", fixture.host, "{}"); status != http.StatusNotFound {
			t.Fatalf("games can be created directly: status %d", status)
		}
	})

	t.Run("bot requests have meaningful statuses", func(t *testing.T) {
		const path = "/v1/rooms/BOTROOM/bots"
		fixture.join(t, "BOTROOM", fixture.host, "player1")
		fixture.join(t, "BOTROOM", fixture.other, "player2")
		inactive, sameName := fixture.addBot(t, "Inactive", false), fixture.addBot(t, "Player1", true)
		third, fourth := fixture.addBot(t, "Third", true), fixture.addBot(t, "Fourth", true)
		for _, step := range []struct {
			status              int
			method, token, body string
		}{
			{http.StatusForbidden, "POST", fixture.other, bot},
			{http.StatusOK, "POST", fixture.host, bot},
			{http.StatusConflict, "POST", fixture.host, bot},
			{http.StatusConflict, "POST", fixture.host, sameName},
			{http.StatusNotFound, "POST", fixture.host, inactive},
			{http.StatusNotFound, "POST", fixture.host, fmt.Sprintf(`{"id":%q}`, uuid.New())},
			{http.StatusUnprocessableEntity, "POST", fixture.host, `{}`},
			{http.StatusUnprocessableEntity, "POST", fixture.host, `{"id":"x"}`},
			{http.StatusOK, "POST", fixture.host, second},
			{http.StatusOK, "POST", fixture.host, third},
			{http.StatusConflict, "POST", fixture.host, fourth},
			{http.StatusForbidden, "DELETE", fixture.other, bot},
			{http.StatusNotFound, "DELETE", fixture.host, fourth},
			{http.StatusOK, "DELETE", fixture.host, bot},
			{http.StatusNotFound, "DELETE", fixture.host, bot},
		} {
			fixture.expect(t, step.status, step.method, path, step.token, step.body)
		}
	})

	t.Run("start requests are validated", func(t *testing.T) {
		const path = "/v1/rooms/STARTROOM/start"
		fixture.join(t, "STARTROOM", fixture.host, "player1")
		fixture.expect(t, http.StatusBadRequest, "POST", path, fixture.host, start)
		fixture.join(t, "STARTROOM", fixture.other, "player2")
		fixture.expect(t, http.StatusForbidden, "POST", path, fixture.other, start)
		fixture.expect(t, http.StatusUnprocessableEntity, "POST", path, fixture.host, start)
		fixture.expect(t, http.StatusUnprocessableEntity, "POST", path, fixture.host, fmt.Sprintf(`{"word_pack_id":%q}`, uuid.New()))

		if err := app.models.Words.Insert(&data.Word{WordPackID: pack.ID, Text: "castle", Difficulty: "easy"}); err != nil {
			t.Fatal(err)
		}
		for _, settings := range []string{`[]`, `null`, `"text"`, `{"a":"` + strings.Repeat("x", maxSettingsBytes) + `"}`, `{"a":"\u0000"}`} {
			fixture.expect(t, http.StatusBadRequest, "POST", path, fixture.host,
				fmt.Sprintf(`{"word_pack_id":%q,"settings_snapshot":%s}`, pack.ID, settings))
		}
		fixture.expect(t, http.StatusCreated, "POST", path, fixture.host, start)
		fixture.expect(t, http.StatusConflict, "POST", path, fixture.host, start)
		fixture.expect(t, http.StatusConflict, "POST", "/v1/rooms/STARTROOM/bots", fixture.host, bot)
	})

	t.Run("one person cannot open many rooms", func(t *testing.T) {
		app.roomManager.SetRoomLimits(100, 0)
		defer app.roomManager.SetRoomLimits(100, 5)
		fixture.expect(t, http.StatusTooManyRequests, "POST", "/v1/rooms/ONEMORE/ws-ticket", fixture.host, "")
		fixture.expect(t, http.StatusTooManyRequests, "GET", "/v1/rooms/ONEMORE/ws", fixture.host, "")
		fixture.expect(t, http.StatusCreated, "POST", "/v1/rooms/BOTROOM/ws-ticket", fixture.host, "")
		app.roomManager.SetRoomLimits(0, 5)
		fixture.expect(t, http.StatusServiceUnavailable, "POST", "/v1/rooms/ONEMORE/ws-ticket", fixture.host, "")
	})

	t.Run("an invalid game ID gets one answer", func(t *testing.T) {
		fixture.expect(t, http.StatusBadRequest, "GET", "/v1.rooms/gameFinalScore/nonsense", fixture.host, "")
		fixture.expect(t, http.StatusOK, "GET", "/v1.rooms/gameFinalScore/"+uuid.NewString(), fixture.host, "")
	})
}

// slowLifecycle never finishes saving a new game.
type slowLifecycle struct{ realtime.GameLifecycle }

func (slowLifecycle) StartGame(ctx context.Context, _ realtime.GamePersistenceRequest) (*realtime.GamePersistenceResult, error) {
	<-ctx.Done()
	return nil, ctx.Err()
}

func TestSlowStartIsAnswered(t *testing.T) {
	if startTimeout := realtime.DefaultRoomSettings().StartTimeout; startTimeout >= startRequestTimeout || startRequestTimeout >= serverWriteTimeout {
		t.Fatalf("timeouts must increase: save %s, request %s, write %s", startTimeout, startRequestTimeout, serverWriteTimeout)
	}
	app, server := NewTestApplicationE2E(t)
	app.roomManager = realtime.NewRoomManager(slowLifecycle{})
	app.roomManager.SetRoomSettings(realtime.RoomSettings{StartTimeout: 50 * time.Millisecond})
	fixture := &roomFixture{app: app, server: server}
	for i := range 2 {
		token, err := GetAuthenticatedGuest(server, i+1)
		if err != nil {
			t.Fatal(err)
		}
		fixture.join(t, "SLOWROOM", *token, fmt.Sprintf("player%d", i+1))
		if i == 0 {
			fixture.host = *token
		}
	}
	fixture.expect(t, http.StatusGatewayTimeout, "POST", "/v1/rooms/SLOWROOM/start", fixture.host,
		fmt.Sprintf(`{"word_pack_id":%q}`, uuid.New()))
}

// deafLifecycle saves new games, but loses the reply while deaf is set.
type deafLifecycle struct {
	realtime.GameLifecycle
	deaf atomic.Bool
}

func (l *deafLifecycle) StartGame(ctx context.Context, request realtime.GamePersistenceRequest) (*realtime.GamePersistenceResult, error) {
	result, err := l.GameLifecycle.StartGame(ctx, request)
	if err == nil && l.deaf.Load() {
		return nil, context.DeadlineExceeded
	}
	return result, err
}

func TestHostCanStartAgainAfterALostReply(t *testing.T) {
	app, server := NewTestApplicationE2E(t)
	lifecycle := &deafLifecycle{GameLifecycle: newGameLifecycleService(app.models)}
	lifecycle.deaf.Store(true)
	app.roomManager = realtime.NewRoomManager(lifecycle)
	app.roomManager.SetRoomSettings(realtime.RoomSettings{SaveRetry: realtime.RetryPolicy{
		MaxAttempts: 2, InitialBackoff: time.Millisecond, MaxBackoff: time.Millisecond,
	}})
	pack := &data.WordPack{Name: "Pack", Slug: "pack", IsActive: true}
	if err := app.models.WordPacks.Insert(pack); err != nil {
		t.Fatal(err)
	}
	if err := app.models.Words.Insert(&data.Word{WordPackID: pack.ID, Text: "castle", Difficulty: "easy"}); err != nil {
		t.Fatal(err)
	}
	fixture := &roomFixture{app: app, server: server}
	for i := range 2 {
		token, err := GetAuthenticatedGuest(server, i+1)
		if err != nil {
			t.Fatal(err)
		}
		fixture.join(t, "DEAFROOM", *token, fmt.Sprintf("player%d", i+1))
		if i == 0 {
			fixture.host = *token
		}
	}
	const path = "/v1/rooms/DEAFROOM/start"
	body := fmt.Sprintf(`{"word_pack_id":%q}`, pack.ID)
	fixture.expect(t, http.StatusGatewayTimeout, "POST", path, fixture.host, body)
	lifecycle.deaf.Store(false)
	status, response := fixture.request(t, "POST", path, fixture.host, body)
	if status != http.StatusCreated {
		t.Fatalf("the second attempt got status %d: %s", status, response)
	}
	checkStartContract(t, response)
}

var (
	updateContract = flag.Bool("update-contract", false, "write the start response to the contract directory")
	anyID          = regexp.MustCompile(`"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"`)
	anyTime        = regexp.MustCompile(`"\d{4}-\d\d-\d\dT[^"]*"`)
)

// checkStartContract compares the response with the file that the tests of the
// website read. IDs and times change with every run, so all are made equal.
func checkStartContract(t *testing.T, response string) {
	t.Helper()
	const path = "../../contract/start_game_response.json"
	response = anyID.ReplaceAllString(response, `"c0000000-0000-4000-8000-000000000001"`)
	response = anyTime.ReplaceAllString(response, `"2026-01-01T00:00:00Z"`)
	var got bytes.Buffer
	if err := json.Indent(&got, []byte(strings.TrimSpace(response)), "", "  "); err != nil {
		t.Fatal(err)
	}
	got.WriteByte('\n')
	if *updateContract {
		if err := os.WriteFile(path, got.Bytes(), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if got.String() != string(want) {
		t.Fatalf("the response differs from %s; repeat with -update-contract if that is intended, and run the tests of the website\n%s", path, got.String())
	}
}
