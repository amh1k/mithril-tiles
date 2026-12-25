package realtime

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

// wsClient is a player connected through a real WebSocket.
type wsClient struct {
	t        *testing.T
	conn     *websocket.Conn
	closed   chan struct{}
	closeErr error // set before closed is closed

	mu       sync.Mutex
	messages []string
}

func newRoomServer(t *testing.T, room *Room, principals ...data.Principal) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		for _, principal := range principals {
			if principal.DisplayName() == r.URL.Query().Get("name") {
				HandlePlayer(conn, room, &principal, r.Context())
			}
		}
	}))
	t.Cleanup(server.Close)
	t.Cleanup(room.close) // runs first, so that handlers can finish
	return "ws" + strings.TrimPrefix(server.URL, "http")
}

func dial(t *testing.T, url, name string) *wsClient {
	t.Helper()
	conn, _, err := websocket.Dial(context.Background(), url+"?name="+name, nil)
	if err != nil {
		t.Fatal(err)
	}
	conn.SetReadLimit(1 << 20)
	client := &wsClient{t: t, conn: conn, closed: make(chan struct{})}
	go func() {
		defer close(client.closed)
		for {
			_, message, err := conn.Read(context.Background())
			if err != nil {
				client.closeErr = err
				return
			}
			client.mu.Lock()
			client.messages = append(client.messages, string(message))
			client.mu.Unlock()
		}
	}()
	t.Cleanup(func() { _ = conn.CloseNow() })
	return client
}

func (c *wsClient) emit(kind string, content any) {
	c.t.Helper()
	encoded, err := json.Marshal(map[string]any{"type": kind, "data": content})
	if err != nil {
		c.t.Fatal(err)
	}
	if err := c.conn.Write(context.Background(), websocket.MessageText, encoded); err != nil {
		c.t.Fatal(err)
	}
}

func (c *wsClient) say(text string) { c.emit("chat_message", text) }

// await returns the first message received so far or later that contains text.
func (c *wsClient) await(text string) string {
	c.t.Helper()
	var found string
	eventually(c.t, "the client receives "+text, func() bool {
		c.mu.Lock()
		defer c.mu.Unlock()
		for _, message := range c.messages {
			if strings.Contains(message, text) {
				found = message
				return true
			}
		}
		return false
	})
	return found
}

func (c *wsClient) has(text string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return slices.ContainsFunc(c.messages, func(message string) bool { return strings.Contains(message, text) })
}

func (c *wsClient) awaitClose(code websocket.StatusCode) {
	c.t.Helper()
	select {
	case <-c.closed:
	case <-time.After(5 * time.Second):
		c.t.Fatalf("connection was not closed with %d", code)
	}
	if got := websocket.CloseStatus(c.closeErr); got != code {
		c.t.Fatalf("connection closed with %d (%v), want %d", got, c.closeErr, code)
	}
}

func TestFullGameOverWebSocketsWithReconnects(t *testing.T) {
	lifecycle := &fakeLifecycle{}
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	settings.InterRoundPause = 200 * time.Millisecond
	settings.ReconnectGrace = time.Hour
	settings.HintTimes = []time.Duration{100 * time.Millisecond, time.Hour}
	settings.FinishedRoomLinger = 300 * time.Millisecond
	room := newRunningRoom(t, lifecycle, settings)
	host, other := guest("Host"), guest("Other")
	url := newRoomServer(t, room, host, other)

	clients := map[string]*wsClient{"Host": dial(t, url, "Host")}
	clients["Host"].await("room_snapshot")
	clients["Other"] = dial(t, url, "Other")
	clients["Other"].await("room_snapshot")
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	drawer, guesser := roles(room, host, other)
	drawing, guessing := drawer.DisplayName(), guesser.DisplayName()
	clients[drawing].await(`"type":"drawer_word","data":{"word":"castle"`)

	strokeData := map[string]any{"from_x": 0.1, "from_y": 0.2, "to_x": 0.3, "to_y": 0.4, "color": "#123456", "brush_size": 0.01}
	clients[drawing].emit("draw_stroke", strokeData)
	clients[guessing].await("#123456")
	hint := clients[guessing].await("guesser_word")

	// The guesser's network drops and returns.
	_ = clients[guessing].conn.CloseNow()
	eventually(t, "the seat is held", func() bool {
		return room.inspect(func() bool { return room.seatLocked(newPrincipalScoreKey(guesser)).disconnected })
	})
	clients[guessing] = dial(t, url, guessing)
	canvas := clients[guessing].await("canvas_state")
	if !strings.Contains(canvas, `"round_number":1,"strokes":[{"from_x":0.1,"from_y":0.2,"to_x":0.3,"to_y":0.4,"color":"#123456","brush_size":0.01}]`) {
		t.Fatalf("unexpected canvas: %s", canvas)
	}
	if got := clients[guessing].await("guesser_word"); got != hint {
		t.Fatalf("returning guesser got hint %s, want %s", got, hint)
	}
	clients[guessing].say("/guess castle")
	clients[guessing].await("Correct Guess! Congrats")

	// The drawer reloads the page: the new connection replaces the old one.
	reloaded := dial(t, url, drawing)
	reloaded.await("drawer_word")
	reloaded.await("canvas_state")
	clients[drawing].awaitClose(closeSessionReplaced)
	clients[drawing] = reloaded

	// A stroke between rounds must not silence the player.
	room.finishRound(1)
	reloaded.await("Round1 has ended")
	reloaded.emit("draw_stroke", strokeData)
	reloaded.say("still here")
	clients[guessing].await("still here")

	reloaded.await("Round2 has started")
	room.finishRound(2)
	for _, client := range clients {
		client.await("Game has ended")
		client.awaitClose(closeRoomClosed)
	}
	for _, principal := range []data.Principal{drawer, guesser} {
		want := map[string]int{drawing: 2, guessing: 3}[principal.DisplayName()]
		if points, found := pointsOf(lifecycle.endGames[0].Scores, principal); !found || points != want {
			t.Fatalf("%s finished with %d points, want %d", principal.DisplayName(), points, want)
		}
	}
	if len(lifecycle.endRounds) != 2 || len(lifecycle.abandoned) != 0 {
		t.Fatalf("expected two saved rounds and no abandonment: %+v", lifecycle.calls)
	}
}

func TestCloseCodesForFullRoomAndQuit(t *testing.T) {
	settings := fastSettings()
	settings.ReconnectGrace = time.Hour
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	quitter, late := guest("Quitter"), guest("Late")
	url := newRoomServer(t, room, quitter, late)
	client := dial(t, url, "Quitter")
	client.await("room_snapshot")
	for range MaxPlayers - 1 {
		join(t, room, guest("Filler"))
	}

	dial(t, url, "Late").awaitClose(closeRoomFull)

	client.say("/quit")
	client.await("Goodbye!")
	client.awaitClose(closePlayerQuit)
	dial(t, url, "Late").await("room_snapshot")
}

func TestSilentPlayerStaysWhileAnsweringPings(t *testing.T) {
	settings := fastSettings()
	settings.PingInterval = 10 * time.Millisecond
	settings.PingTimeout = time.Second // a busy machine needs time to answer
	settings.ReconnectGrace = 10 * time.Millisecond
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	silent, dead := guest("Silent"), guest("Dead")
	url := newRoomServer(t, room, silent, dead)
	client := dial(t, url, "Silent")
	client.await("room_snapshot")

	// This client never reads, so it never answers a ping.
	conn, _, err := websocket.Dial(context.Background(), url+"?name=Dead", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()

	client.await("Dead joined the room")
	client.await("Dead left the room")
	select {
	case <-client.closed:
		t.Fatal("responsive player was disconnected")
	default:
	}
}

func TestConnectionLostWhileJoiningLeavesNoGhost(t *testing.T) {
	settings := fastSettings()
	settings.ReconnectGrace = time.Millisecond
	room, err := NewRoom("GHOST001", &fakeLifecycle{}, func(string) {})
	if err != nil {
		t.Fatal(err)
	}
	room.settings = settings
	principal := guest("Ghost")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		HandlePlayer(conn, room, &principal, ctx)
	}))
	t.Cleanup(server.Close)
	t.Cleanup(room.close)

	client := dial(t, "ws"+strings.TrimPrefix(server.URL, "http"), "Ghost")
	client.await("Welcome")
	request := <-room.join // taken by the room, but not answered yet
	cancel()
	seated := make(chan struct{})
	go func() {
		room.handleJoin(request)
		close(seated)
		room.Run()
	}()
	<-seated

	eventually(t, "the ghost is removed", func() bool {
		room.messageMu.Lock()
		defer room.messageMu.Unlock()
		messages := room.messages.Latest(10)
		return len(messages) > 0 && strings.Contains(messages[len(messages)-1].Content, "Ghost left the room")
	})
}

func TestRoomSendsStopWhenTheRoomCloses(t *testing.T) {
	room, err := NewRoomUnitTest("closing")
	if err != nil {
		t.Fatal(err)
	}
	finished := make(chan error, 1)
	go func() { finished <- deliver(context.Background(), room, room.broadcast, "nobody is reading") }()
	room.close()
	select {
	case err := <-finished:
		if err != ErrRoomClosed {
			t.Fatalf("expected ErrRoomClosed, got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("send kept waiting for a closed room")
	}
}

func TestCanvasFitsAWholeRound(t *testing.T) {
	const strokesPerSecond = 60 // of our client
	if needed := int(DefaultRoomSettings().RoundDuration.Seconds()) * strokesPerSecond; maxCanvasStrokes < needed {
		t.Fatalf("the canvas keeps %d strokes, a round can have %d", maxCanvasStrokes, needed)
	}
	stroke := DrawStroke{FromX: 1.0 / 3, FromY: 2.0 / 3, ToX: 1.0 / 7, ToY: 6.0 / 7, Color: "#111827", BrushSize: 0.012}
	message, err := canvasStateMessage(1, slices.Repeat([]DrawStroke{stroke}, maxCanvasStrokes))
	if err != nil {
		t.Fatal(err)
	}
	if len(message) > 450<<10 {
		t.Fatalf("a full canvas takes %d KB, too much for a slow connection", len(message)>>10)
	}
	if !strings.Contains(message, `"from_x":0.3333,"from_y":0.6667,"to_x":0.1429,"to_y":0.8571`) {
		t.Fatalf("unexpected positions: %.200s", message)
	}
}

func TestCanvasKeepsTheLatestStrokesOnly(t *testing.T) {
	room, err := NewRoomUnitTest("canvas")
	if err != nil {
		t.Fatal(err)
	}
	drawer := &Player{Principal: guest("Drawer")}
	room.players[drawer] = true
	room.currentDrawer = drawer
	room.RoundState = RoundStateStarted
	for i := range maxCanvasStrokes + 10 {
		room.handleDrawStroke(DrawStroke{ActorID: drawer.Principal.ID(), BrushSize: float64(i)})
	}
	if len(room.strokes) != maxCanvasStrokes || room.strokes[0].BrushSize != 10 {
		t.Fatalf("kept %d strokes starting at %v", len(room.strokes), room.strokes[0].BrushSize)
	}
	room.RoundState = RoundStateIdle
	room.handleDrawStroke(DrawStroke{ActorID: drawer.Principal.ID(), BrushSize: -1})
	if room.strokes[maxCanvasStrokes-1].BrushSize == -1 {
		t.Fatal("a stroke after the round was recorded")
	}
}
