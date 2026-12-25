package realtime

import (
	"context"
	"testing"
	"time"
)

func startedRoomWithClients(t *testing.T) (room *Room, drawing, guessing *wsClient, drawer, guesser *Player) {
	t.Helper()
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	settings.ReconnectGrace = time.Hour
	settings.HintTimes = []time.Duration{time.Hour}
	room = newRunningRoom(t, &fakeLifecycle{}, settings)
	host, other := guest("Host"), guest("Other")
	url := newRoomServer(t, room, host, other)
	clients := map[string]*wsClient{"Host": dial(t, url, "Host")}
	clients["Host"].await("room_snapshot")
	clients["Other"] = dial(t, url, "Other")
	clients["Other"].await("room_snapshot")
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	drawerPrincipal, guesserPrincipal := roles(room, host, other)
	room.mu.Lock()
	drawer = room.seatLocked(newPrincipalScoreKey(drawerPrincipal))
	guesser = room.seatLocked(newPrincipalScoreKey(guesserPrincipal))
	room.mu.Unlock()
	return room, clients[drawerPrincipal.DisplayName()], clients[guesserPrincipal.DisplayName()], drawer, guesser
}

func messagesRead(player *Player) int {
	player.Mu.Lock()
	defer player.Mu.Unlock()
	return player.MessagesRecv
}

func TestConnectionsEndWhenARoomPanicsWithTheLockHeld(t *testing.T) {
	room, drawing, guessing, drawer, guesser := startedRoomWithClients(t)
	drawer.markActive()
	drawer.Mu.Lock()
	before := drawer.LastActive
	drawer.Mu.Unlock()

	locked, fail := make(chan struct{}), make(chan struct{})
	room.goSafe("test", func() {
		room.mu.Lock()
		close(locked)
		<-fail
		panic("boom")
	})
	<-locked
	drawing.emit("draw_stroke", map[string]any{"from_x": 0, "from_y": 0, "to_x": 1, "to_y": 1, "color": "#000000", "brush_size": 0.01})
	guessing.say("/guess tower")
	eventually(t, "both messages are read", func() bool {
		drawer.Mu.Lock()
		defer drawer.Mu.Unlock()
		return drawer.LastActive.After(before) && messagesRead(guesser) == 1
	})
	guesser.needsCanvas.Store(true) // its writer asks for the drawing next
	guesser.send("anything")
	close(fail)
	eventually(t, "all connections end", func() bool { return room.connections.Load() == 0 })
}

// The connection ends while the message waits for a busy room.
func TestAcceptedGuessCountsAfterTheConnectionIsLost(t *testing.T) {
	for _, message := range []string{"/guess castle", "is it a castle?"} {
		t.Run(message, func(t *testing.T) {
			for range 10 {
				room, _, guessing, _, guesser := startedRoomWithClients(t)
				release := make(chan struct{})
				room.mu.Lock()
				room.listPlayers <- &Player{Type: botPlayer} // keeps the loop busy
				go func() { <-release; room.mu.Unlock() }()

				guessing.say(message)
				eventually(t, "the message is read", func() bool { return messagesRead(guesser) == 1 })
				guesser.cancelConnection()
				time.Sleep(time.Millisecond)
				close(release)
				eventually(t, "the connection has ended", func() bool {
					return room.inspect(func() bool { return guesser.disconnected })
				})
				if !room.inspect(func() bool { return room.scores[newPrincipalScoreKey(guesser.Principal)] == 5 }) {
					t.Fatal("a guess that was read did not count")
				}
			}
		})
	}
}

// A guess and the end of a connection must be handled in this order.
func TestGuessIsJudgedBeforeALaterDisconnect(t *testing.T) {
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	settings.HintTimes = []time.Duration{time.Hour}
	for range 20 {
		room := newRunningRoom(t, &fakeLifecycle{}, settings)
		host, other := guest("Host"), guest("Other")
		players := map[string]*Player{"Host": join(t, room, host), "Other": join(t, room, other)}
		if err := startGame(room, host); err != nil {
			t.Fatal(err)
		}
		_, guesser := roles(room, host, other)
		room.mu.Lock()
		room.listPlayers <- &Player{Type: botPlayer} // keeps the loop busy
		done := make(chan struct{})
		go func() {
			defer close(done)
			_ = room.SubmitGuess(context.Background(), SubmitGuessCommand{ParticipantID: guesser.ID(), Text: "castle", currentRound: true})
			room.leave <- players[guesser.DisplayName()]
		}()
		time.Sleep(time.Millisecond)
		room.mu.Unlock()
		<-done
		eventually(t, "the disconnect is handled", func() bool {
			return room.inspect(func() bool { return players[guesser.DisplayName()].disconnected })
		})
		if !room.inspect(func() bool { return room.correctGuesses == 1 }) {
			t.Fatal("the disconnect overtook the guess")
		}
	}
}
