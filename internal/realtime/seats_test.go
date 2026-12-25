package realtime

import (
	"errors"
	"strings"
	"testing"
	"time"

	"mithrilTiles.abdulmoiz.net/internal/data"
)

func seatOf(snapshot RoomSnapshot, principal data.Principal) *RoomPlayer {
	for i := range snapshot.Players {
		if snapshot.Players[i].ID == principal.ID() {
			return &snapshot.Players[i]
		}
	}
	return nil
}

func disconnect(room *Room, player *Player) {
	room.leave <- player
	room.broadcast <- "disconnect was processed"
}

func drainContains(player *Player, text string) bool {
	found := false
	for {
		select {
		case message := <-player.Outgoing:
			found = found || strings.Contains(message, text)
		default:
			return found
		}
	}
}

func TestNewConnectionTakesOverTheSeat(t *testing.T) {
	settings := fastSettings()
	settings.RoundDuration = time.Minute
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	host, other := guest("Host"), guest("Other")
	players := map[string]*Player{"Host": join(t, room, host), "Other": join(t, room, other)}
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	drawer, guesser := roles(room, host, other)
	room.guess(t, guesser, "castle")
	drainContains(players[drawer.DisplayName()], "")
	lastSnapshot(t, join(t, room, guest("Spectator")))
	drainContains(players[drawer.DisplayName()], "")

	secondTab := join(t, room, guesser)
	if drainContains(players[drawer.DisplayName()], "the room ***") {
		t.Fatal("taking over a seat was announced as a join or leave")
	}
	if !players[guesser.DisplayName()].replaced.Load() {
		t.Fatal("old connection was not marked as replaced")
	}
	room.guess(t, guesser, "castle") // must not be paid again
	drawerTab := join(t, room, drawer)
	room.guess(t, drawer, "castle") // must not guess their own word

	// The old connections notice late that they are gone.
	disconnect(room, players["Host"])
	disconnect(room, players["Other"])

	snapshot := lastSnapshot(t, drawerTab)
	if len(snapshot.Players) != 3 {
		t.Fatalf("expected 3 seats, got %d", len(snapshot.Players))
	}
	for principal, score := range map[*data.Principal]int{&guesser: 5, &drawer: 0} {
		if seat := seatOf(snapshot, *principal); seat == nil || !seat.IsConnected || seat.Score != score {
			t.Fatalf("seat of %s = %+v, want score %d", principal.DisplayName(), seat, score)
		}
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	if room.HostPlayer == nil || room.HostPlayer.Principal.ID() != host.ID() || !room.players[room.HostPlayer] {
		t.Fatal("host role did not move to the new connection")
	}
	if room.currentDrawer != drawerTab || !room.players[secondTab] {
		t.Fatal("drawer role did not move to the new connection")
	}
}

func TestTakeoverWorksInAFullRoomAndNewPlayersAreRefused(t *testing.T) {
	room := newRunningRoom(t, &fakeLifecycle{}, fastSettings())
	host := guest("Host")
	join(t, room, host)
	for range MaxPlayers - 1 {
		join(t, room, guest("Filler"))
	}
	if err := tryJoin(room, &Player{Type: humanPlayer, Principal: guest("Sixth"), Outgoing: make(chan string, 10)}); !errors.Is(err, ErrRoomFull) {
		t.Fatalf("expected ErrRoomFull, got %v", err)
	}
	join(t, room, host)
}

func TestHeldSeatKeepsRoleAndScoreUntilReturn(t *testing.T) {
	settings := fastSettings()
	settings.RoundDuration = time.Minute
	settings.ReconnectGrace = time.Minute
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	host, other := guest("Host"), guest("Other")
	hostPlayer, otherPlayer := join(t, room, host), join(t, room, other)
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	_, guesser := roles(room, host, other)
	room.guess(t, guesser, "castle")

	disconnect(room, hostPlayer)
	snapshot := lastSnapshot(t, otherPlayer)
	if seat := seatOf(snapshot, host); seat == nil || seat.IsConnected || snapshot.HostID != host.ID() {
		t.Fatalf("expected a held host seat, got %+v with host %s", seat, snapshot.HostID)
	}

	returned := join(t, room, host)
	snapshot = lastSnapshot(t, returned)
	if seat := seatOf(snapshot, host); !seat.IsConnected || snapshot.HostID != host.ID() {
		t.Fatalf("host was not restored: %+v", seat)
	}
	if seat := seatOf(snapshot, guesser); seat.Score != 5 || seat.TotalScore != 5 {
		t.Fatalf("score was not kept: %+v", seat)
	}
}

func TestExpiredSeatPassesHostToAConnectedHuman(t *testing.T) {
	room := newRunningRoom(t, &fakeLifecycle{}, fastSettings())
	host, other := guest("Host"), guest("Other")
	hostPlayer := join(t, room, host)
	addBot(t, room, host, "Bot")
	otherPlayer := join(t, room, other)

	disconnect(room, hostPlayer)
	waitForMessage(t, otherPlayer.Outgoing, "Host left the room")
	eventually(t, "the other human is host", func() bool {
		return room.inspect(func() bool { return samePlayer(room.HostPlayer, otherPlayer) })
	})
}

func TestReturningHumanBecomesHostOfARoomWithOnlyBots(t *testing.T) {
	room := newRunningRoom(t, &fakeLifecycle{}, fastSettings())
	host := guest("Host")
	hostPlayer := join(t, room, host)
	addBot(t, room, host, "Bot")

	disconnect(room, hostPlayer)
	eventually(t, "the seat is given up", func() bool {
		return room.inspect(func() bool { return len(room.players) == 1 && room.HostPlayer == nil })
	})
	returned := join(t, room, host)
	if snapshot := lastSnapshot(t, returned); snapshot.HostID != host.ID() {
		t.Fatal("returning human did not become host")
	}
}

func TestQuittingSkipsTheGracePeriod(t *testing.T) {
	settings := fastSettings()
	settings.ReconnectGrace = time.Hour
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	join(t, room, guest("Host"))
	quitter := join(t, room, guest("Quitter"))
	removeForGood(room, quitter)
	eventually(t, "the seat is free", func() bool {
		return room.inspect(func() bool { return len(room.players) == 1 })
	})
}

func TestHeldSeatIsReleasedForANewPlayerOnlyInTheLobby(t *testing.T) {
	settings := fastSettings()
	settings.RoundDuration = time.Minute
	settings.ReconnectGrace = time.Hour
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	host := guest("Host")
	join(t, room, host)
	var last *Player
	for range MaxPlayers - 1 {
		last = join(t, room, guest("Filler"))
	}
	disconnect(room, last)
	newcomer := join(t, room, guest("Newcomer"))

	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	disconnect(room, newcomer)
	err := tryJoin(room, &Player{Type: humanPlayer, Principal: guest("Another"), Outgoing: make(chan string, 10)})
	if !errors.Is(err, ErrRoomFull) {
		t.Fatalf("expected the held seat to be kept during a game, got %v", err)
	}
}

func TestRoundEndsEarlyWhenTheDrawerIsGoneForGood(t *testing.T) {
	lifecycle := &fakeLifecycle{}
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	room := newRunningRoom(t, lifecycle, settings)
	host, other, third := guest("Host"), guest("Other"), guest("Third")
	players := map[string]*Player{"Host": join(t, room, host), "Other": join(t, room, other)}
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	join(t, room, third)
	drawer, _ := roles(room, host, other)
	disconnect(room, players[drawer.DisplayName()])
	waitForRound(t, room, 2)
}

func TestBotsDoNotKeepPlayingAlone(t *testing.T) {
	lifecycle := &fakeLifecycle{}
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	room := newRunningRoom(t, lifecycle, settings)
	host := guest("Host")
	player := join(t, room, host)
	addBot(t, room, host, "Bot One")
	addBot(t, room, host, "Bot Two")
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	disconnect(room, player)

	select {
	case <-room.done:
	case <-time.After(5 * time.Second):
		t.Fatal("room without humans was not freed")
	}
	if !lifecycle.read(func() bool { return len(lifecycle.abandoned) == 1 && len(lifecycle.endGames) == 0 }) {
		t.Fatal("expected the game to be abandoned")
	}
}

func TestPlayersLeavingWhileTheGameStartsAbandonIt(t *testing.T) {
	saving, release := make(chan struct{}), make(chan struct{})
	lifecycle := &fakeLifecycle{onStartGame: func(int) error { close(saving); <-release; return nil }}
	room := newRunningRoom(t, lifecycle, fastSettings())
	host := guest("Host")
	players := []*Player{join(t, room, host), join(t, room, guest("Other"))}
	go func() { _ = startGame(room, host) }()
	<-saving
	for _, player := range players {
		removeForGood(room, player)
	}
	room.broadcast <- "removals were processed"
	close(release)
	eventually(t, "the game is abandoned", func() bool {
		return lifecycle.read(func() bool { return len(lifecycle.abandoned) == 1 })
	})
}
