package main

import (
	"context"
	"fmt"
	"net"
	"net/http/httptest"
	"os"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/coder/websocket"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

func TestSignalShutsTheServerDownInOrder(t *testing.T) {
	app, testServer := NewTestApplicationE2E(t)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	quit := make(chan os.Signal, 1)
	stopped := make(chan error, 1)
	go func() { stopped <- app.serveUntil(listener, quit) }()
	fixture := &roomFixture{app: app, server: &httptest.Server{URL: "http://" + listener.Addr().String()}}

	pack := &data.WordPack{Name: "Shutdown", Slug: "shutdown", IsActive: true}
	if err := app.models.WordPacks.Insert(pack); err != nil {
		t.Fatal(err)
	}
	if err := app.models.Words.Insert(&data.Word{WordPackID: pack.ID, Text: "castle", Difficulty: "easy"}); err != nil {
		t.Fatal(err)
	}
	var tokens []string
	var closed []<-chan error
	for i := range 2 {
		token, err := GetAuthenticatedGuest(testServer, i+1)
		if err != nil {
			t.Fatal(err)
		}
		tokens = append(tokens, *token)
		player := fixture.join(t, "STOPPING", *token, fmt.Sprintf("player%d", i+1))
		closed = append(closed, player.Errors)
	}
	fixture.server = testServer // shares the application, and has a client
	fixture.expect(t, 201, "POST", "/v1/rooms/STOPPING/start", tokens[0], fmt.Sprintf(`{"word_pack_id":%q}`, pack.ID))

	quit <- syscall.SIGTERM
	select {
	case err := <-stopped:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(shutdownTimeout + time.Second):
		t.Fatal("the server did not stop")
	}
	for _, errors := range closed {
		select {
		case err := <-errors:
			if websocket.CloseStatus(err) != websocket.StatusServiceRestart {
				t.Fatalf("player was disconnected with %v", err)
			}
		case <-time.After(time.Second):
			t.Fatal("player was not disconnected")
		}
	}
	var status string
	err = app.models.Games.DB.QueryRow(context.Background(), `SELECT status FROM games WHERE room_code = 'STOPPING'`).Scan(&status)
	if err != nil || status != "abandoned" {
		t.Fatalf("game has status %q (%v), want abandoned", status, err)
	}
	if _, err := net.Dial("tcp", strings.TrimPrefix(listener.Addr().String(), "http://")); err == nil {
		t.Fatal("the server still accepts connections")
	}
	fixture.expect(t, 503, "POST", "/v1/rooms/ANOTHER/ws-ticket", tokens[0], "")
}
