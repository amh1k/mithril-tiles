package realtime

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestLaggingPlayerGetsTheWholeDrawingInsteadOfSkippedStrokes(t *testing.T) {
	room, err := NewRoomUnitTest("lagging")
	if err != nil {
		t.Fatal(err)
	}
	drawer := &Player{Principal: guest("Drawer"), Outgoing: make(chan string, 8)}
	viewer := &Player{Principal: guest("Viewer"), Outgoing: make(chan string, 8)}
	room.players[drawer], room.players[viewer] = true, true
	room.currentDrawer = drawer
	room.currentRoundNo = 1
	room.RoundState = RoundStateStarted
	draw := func() { room.handleDrawStroke(DrawStroke{ActorID: drawer.Principal.ID(), Color: "#000000"}) }

	for range 20 {
		draw()
	}
	if got := len(viewer.Outgoing); got != 4 {
		t.Fatalf("strokes use %d places of the queue, want 4", got)
	}
	if !viewer.send("important") || viewer.tooSlow.Load() {
		t.Fatal("strokes left no room for an important message")
	}
	if len(drawer.Outgoing) != 0 {
		t.Fatal("strokes were sent back to the drawer")
	}

	if !drainContains(viewer, "important") {
		t.Fatal("important message was lost")
	}
	room.resyncCanvas(viewer)
	canvas := <-viewer.Outgoing
	if !strings.Contains(canvas, `"type":"canvas_state"`) || strings.Count(canvas, "brush_size") != 20 {
		t.Fatalf("expected a canvas with 20 strokes, got %s", canvas)
	}
	draw()
	if !drainContains(viewer, `"type":"draw_stroke"`) {
		t.Fatal("strokes did not resume after the resync")
	}

	// The writer may have emptied the queue just before a stroke was skipped.
	viewer.needsCanvas.Store(true)
	draw()
	if !drainContains(viewer, "canvas_state") {
		t.Fatal("a player with an empty queue was not resynced")
	}
}

func TestPlayerWhoStopsReadingIsAskedToReconnect(t *testing.T) {
	settings := fastSettings()
	settings.ReconnectGrace = time.Minute
	settings.WriteTimeout = time.Minute
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	slow := guest("Slow")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		HandlePlayer(conn, room, &slow, r.Context())
	}))
	t.Cleanup(server.Close)
	t.Cleanup(room.close)
	url := "ws" + strings.TrimPrefix(server.URL, "http")

	conn, _, err := websocket.Dial(context.Background(), url, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	conn.SetReadLimit(-1)
	seat := func() *Player { return room.seatLocked(newPrincipalScoreKey(slow)) }
	eventually(t, "the player is seated", func() bool {
		return room.inspect(func() bool { return seat() != nil })
	})
	room.mu.Lock()
	player := seat()
	room.mu.Unlock()
	large := strings.Repeat("x", 64<<10)
	eventually(t, "the queue overflows", func() bool {
		room.broadcast <- large
		return player.tooSlow.Load()
	})

	for err == nil {
		_, _, err = conn.Read(context.Background())
	}
	if got := websocket.CloseStatus(err); got != closeTooSlow {
		t.Fatalf("connection ended with %v, want close code %d", err, closeTooSlow)
	}
	eventually(t, "the seat is held", func() bool {
		return room.inspect(func() bool { return seat() != nil && seat().disconnected })
	})
	client := dial(t, url, "Slow")
	client.await(`"is_connected":true`)
}
