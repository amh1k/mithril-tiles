package realtime

import (
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

// say sends a chat message and waits until the room has handled it.
func (r *Room) say(player *Player, text string) {
	r.chat <- ChatMessage{from: player, text: text}
	r.listPlayers <- &Player{Type: botPlayer}
}

func (r *Room) whisper(player *Player, text string) {
	r.directMessage <- DirectMessage{from: player, text: text}
	r.listPlayers <- &Player{Type: botPlayer}
}

func received(player *Player) string {
	var all strings.Builder
	for {
		select {
		case message := <-player.Outgoing:
			all.WriteString(message)
		default:
			return all.String()
		}
	}
}

func TestTheWordCannotBeShared(t *testing.T) {
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	settings.HintTimes = []time.Duration{time.Hour}
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	principals := []data.Principal{guest("One"), guest("Two"), guest("Three")}
	players := map[string]*Player{}
	for _, principal := range principals {
		players[principal.DisplayName()] = join(t, room, principal)
	}
	if err := startGame(room, principals[0]); err != nil {
		t.Fatal(err)
	}
	var drawer *Player
	var guessers []*Player
	for name, player := range players {
		if room.inspect(func() bool { return room.currentDrawer.name() == name }) {
			drawer = player
		} else {
			guessers = append(guessers, player)
		}
	}
	spectator := join(t, room, guest("Spectator"))
	everyone := append([]*Player{drawer, spectator}, guessers...)
	clear := func() {
		for _, player := range everyone {
			received(player)
		}
	}
	score := func(player *Player) (points int) {
		room.inspect(func() bool { points = room.scores[newPrincipalScoreKey(player.Principal)]; return true })
		return points
	}
	first, second := guessers[0], guessers[1]

	clear()
	room.say(drawer, "it is a big house")
	room.whisper(drawer, second.name()+" it is a castle")
	if got := received(second); got != "" {
		t.Fatalf("the drawer reached a guesser: %s", got)
	}
	if !strings.Contains(received(drawer), "You are drawing") {
		t.Fatal("the drawer was not told why chat is off")
	}

	// The spectator cannot score and must not learn that the word was right.
	room.say(spectator, "Castle?")
	room.whisper(spectator, first.name()+" castle")
	if got := received(first) + received(second); got != "" {
		t.Fatalf("the spectator's message was delivered: %s", got)
	}
	if got, want := received(spectator), "[Spectator]: Castle?\nMessage sent to "+first.name()+"\n"; got != want {
		t.Fatalf("the spectator noticed the block: got %q, want %q", got, want)
	}

	room.say(first, "maybe a tower")
	if !strings.Contains(received(second), "maybe a tower") {
		t.Fatal("harmless chat was not delivered")
	}
	room.say(first, "or a CASTLE!")
	if score(first) != 5 {
		t.Fatal("a chat message with the word did not count as a guess")
	}
	room.say(first, "yes, castle")
	room.whisper(first, second.name()+" castle")
	if got := received(second); strings.Contains(strings.ToLower(got), "castle") {
		t.Fatalf("a guesser received the word: %s", got)
	}
	if score(first) != 5 || !strings.Contains(received(first), "already guessed") {
		t.Fatal("repeating the word was not refused")
	}
	room.whisper(second, first.name()+" castle")
	if score(second) != 5 {
		t.Fatal("a private message with the word did not count as a guess")
	}
}

func TestListsOfWordsAreNotGuesses(t *testing.T) {
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	settings.HintTimes = []time.Duration{time.Hour}
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	host, other := guest("Host"), guest("Other")
	players := map[string]*Player{}
	for _, principal := range []data.Principal{host, other} {
		players[principal.DisplayName()] = join(t, room, principal)
	}
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	drawerPrincipal, guesserPrincipal := roles(room, host, other)
	drawer, guesser := players[drawerPrincipal.DisplayName()], players[guesserPrincipal.DisplayName()]
	scored := func() bool { return room.inspect(func() bool { return room.correctGuesses > 0 }) }
	stats := func() string { // what the guesser can ask the server for
		received(guesser)
		room.sendHistory(guesser, 100)
		room.sendUserList(guesser)
		if err := handleCommand(t.Context(), guesser, room, "/stats"); err != nil {
			t.Fatal(err)
		}
		return uptime.ReplaceAllString(received(guesser), "")
	}

	list := strings.Repeat("tower ", 59)
	harmless, containing := list+"bridge", list+"castle"
	received(drawer)
	before := stats()
	room.say(guesser, harmless)
	if got, want := received(guesser), "["+guesser.name()+"]: "+harmless+"\n"; got != want {
		t.Fatalf("the guesser sees %q, want %q", got, want)
	}
	afterHarmless := stats()
	received(drawer)
	room.say(guesser, containing)
	if got, want := received(guesser), "["+guesser.name()+"]: "+containing+"\n"; got != want {
		t.Fatalf("the guesser sees %q, want %q", got, want)
	}
	afterContaining := stats()
	if scored() {
		t.Fatal("a list of 60 words counted as a guess")
	}

	// Both messages must have changed everything in the same way.
	line := func(text string) string { return " [system]: [" + guesser.name() + "]: " + text + "\n\n" }
	for _, step := range []struct{ before, after, text string }{
		{before, afterHarmless, harmless},
		{afterHarmless, afterContaining, containing},
	} {
		if !strings.Contains(step.after, line(step.text)) {
			t.Errorf("history lacks the message: %s", step.after)
		}
		for _, counter := range []*regexp.Regexp{totalCounter, sentCounter} {
			if from, to := number(t, counter, step.before), number(t, counter, step.after); to != from+1 {
				t.Errorf("%s went from %d to %d", counter, from, to)
			}
		}
	}
	room.whisper(guesser, drawer.name()+" "+containing)
	if got, want := received(guesser), "Message sent to "+drawer.name()+"\n"; got != want {
		t.Errorf("the guesser sees %q, want %q", got, want)
	}

	// Nobody else notices anything.
	room.sendHistory(drawer, 100)
	room.sendUserList(drawer)
	view := received(drawer)
	if strings.Contains(view, "castle") {
		t.Errorf("the drawer sees the list: %s", view)
	}
	if got, want := number(t, totalCounter, view), number(t, totalCounter, afterHarmless); got != want {
		t.Errorf("the drawer sees %d messages, want %d", got, want)
	}

	// /guess takes nothing but the word.
	for _, text := range []string{containing, "a castle", "castle tower"} {
		room.guess(t, guesserPrincipal, text)
	}
	room.listPlayers <- &Player{Type: botPlayer}
	eventually(t, "the guesses are refused", func() bool { return strings.Count(received(guesser), "Wrong Guess") > 0 })
	if scored() {
		t.Fatal("/guess accepted more than the word")
	}
	room.guess(t, guesserPrincipal, "  CASTLE! ")
	eventually(t, "the guess counts", scored)
}

func TestShortChatWithTheWordIsAGuess(t *testing.T) {
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	host, other := guest("Host"), guest("Other")
	players := []*Player{join(t, room, host), join(t, room, other)}
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	_, guesser := roles(room, host, other)
	for _, player := range players {
		if player.Principal.ID() == guesser.ID() {
			room.say(player, "could it be a castle?")
		}
	}
	if !room.inspect(func() bool { return room.correctGuesses == 1 }) {
		t.Fatal("the guess did not count")
	}
}

var (
	uptime       = regexp.MustCompile(`(Uptime|Last active): .*`)
	totalCounter = regexp.MustCompile(`Total messages: (\d+)`)
	sentCounter  = regexp.MustCompile(`Messages sent: (\d+)`)
)

func number(t *testing.T, pattern *regexp.Regexp, text string) int {
	t.Helper()
	match := pattern.FindStringSubmatch(text)
	if match == nil {
		t.Fatalf("%s is missing in %q", pattern, text)
	}
	value, _ := strconv.Atoi(match[1])
	return value
}

func TestChatDuringTheLobbyIsNotFiltered(t *testing.T) {
	room := newRunningRoom(t, &fakeLifecycle{}, fastSettings())
	one, two := join(t, room, guest("One")), join(t, room, guest("Two"))
	room.say(one, "castle")
	if !strings.Contains(received(two), "[One]: castle\n") {
		t.Fatal("lobby chat was not delivered")
	}
}

func TestNamesAreDistinctAndClean(t *testing.T) {
	room := newRunningRoom(t, &fakeLifecycle{}, fastSettings())
	sam := guest("Sam")
	players := []*Player{join(t, room, sam)}
	for _, name := range []string{"SAM", "Sam (2)", "S\u200bam", "System", "Line\nBreak\u202e", "\n"} {
		player := &Player{Type: humanPlayer, Principal: guest(name)}
		room.inspect(func() bool { room.assignLabelLocked(player); room.players[player] = true; return true })
		players = append(players, player)
	}
	want := []string{"Sam", "SAM (2)", "Sam (2) (2)", "Sam (3)", "System (2)", "Line Break", "Player"}
	for i, player := range players {
		if player.name() != want[i] {
			t.Errorf("player %d is called %q, want %q", i, player.name(), want[i])
		}
	}
	if players[1].Principal.DisplayName() != "SAM" {
		t.Error("the stored name changed")
	}
	if again := join(t, room, sam); again.name() != "Sam" {
		t.Errorf("reconnecting changed the name to %q", again.name())
	}
	if line := (&Player{Principal: guest("a]: hi [b")}).chatName(); strings.ContainsAny(line, "[]") {
		t.Errorf("name can end early in chat: %q", line)
	}
}

// The drawer knows the word and could put it into a name.
func TestNamesDoNotTellTheWord(t *testing.T) {
	room := newRunningRoom(t, &fakeLifecycle{}, untimedSettings())
	host, other := guest("Host"), guest("Other")
	players := map[string]*Player{"Host": join(t, room, host), "Other": join(t, room, other)}
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	drawer, guesser := roles(room, host, other)
	watcher := players[guesser.DisplayName()]
	rename := func(principal data.Principal, name string) data.Principal {
		renamed := *principal.GuestSession
		renamed.DisplayName = name
		return data.Principal{Type: principal.Type, GuestSession: &renamed}
	}
	received(watcher)

	replaced := join(t, room, rename(drawer, "The Castle")) // while still connected
	disconnect(room, replaced)
	returned := join(t, room, rename(drawer, "castle"))
	if got := returned.name(); got != drawer.DisplayName() {
		t.Errorf("the drawer returned as %q", got)
	}
	removeForGood(room, join(t, room, guest("It's a CASTLE!")))
	first, second := join(t, room, guest("castle")), join(t, room, guest("Castle"))
	if first.name() != "Player" || second.name() != "Player (2)" {
		t.Errorf("new players are called %q and %q", first.name(), second.name())
	}
	room.say(first, "hello")
	room.whisper(first, watcher.name()+" hello")
	room.sendUserList(watcher)
	room.sendHistory(watcher, 100)
	room.whisper(watcher, "Player hello")
	if !strings.Contains(received(first), "hello") {
		t.Error("the shown name does not reach its player")
	}
	if got := received(watcher); strings.Contains(strings.ToLower(got), "castle") {
		t.Errorf("the guesser learned the word: %s", got)
	}
	room.whisper(watcher, "castle hello")
	if got := received(watcher); got != "User 'castle' not found\n" {
		t.Errorf("a hidden name was confirmed: %q", got)
	}
	if got := neutralName("player"); got != "Guest" {
		t.Errorf("the neutral name is %q", got)
	}
	if ordinary := join(t, room, guest("Castleford")); ordinary.name() != "Castleford" {
		t.Errorf("an ordinary name became %q", ordinary.name())
	}
}

func TestDirectMessageRecipients(t *testing.T) {
	room := newRunningRoom(t, &fakeLifecycle{}, fastSettings())
	sender := join(t, room, guest("Sender"))
	first := join(t, room, guest("Sam"))
	second := join(t, room, guest("Sam"))
	smith := join(t, room, guest("Sam Smith"))
	third := join(t, room, guest("Sam"))
	everyone := []*Player{sender, first, second, smith, third}

	for _, test := range []struct {
		input     string
		recipient *Player
		text      string
	}{
		{"Sam hello there", first, "hello there"},
		{"sam (2) hello", second, "hello"},
		{"Sam Smith hello", smith, "hello"},
		{`"Sam" Smith is here`, first, "Smith is here"},
		{`"Sam (3)" hi`, third, "hi"},
	} {
		for _, player := range everyone {
			received(player)
		}
		room.whisper(sender, test.input)
		for _, player := range everyone[1:] {
			want := ""
			if player == test.recipient {
				want = "[From Sender]: " + test.text + "\n"
			}
			if got := received(player); got != want {
				t.Errorf("%s: %s received %q, want %q", test.input, player.name(), got, want)
			}
		}
	}

	// Only "Sam (2)" and "Sam (3)" remain, so "Sam" could be either.
	removeForGood(room, first)
	room.whisper(sender, "Sam hello")
	if got := received(second) + received(third); strings.Contains(got, "hello") {
		t.Fatal("an ambiguous name was resolved anyway")
	}
	if !strings.Contains(received(sender), "Several players") {
		t.Fatal("the sender was not told that the name is ambiguous")
	}
	for input, reply := range map[string]string{"Nobody hi": "not found", "Sam": "Usage", "": "Usage", `"Sam`: "Usage"} {
		room.whisper(sender, input)
		if got := received(sender); !strings.Contains(got, reply) {
			t.Errorf("/msg %s replied %q", input, got)
		}
	}
}

func TestHistoryIsBounded(t *testing.T) {
	room, err := NewRoomUnitTest("history")
	if err != nil {
		t.Fatal(err)
	}
	for range 100 {
		room.handleBroadcast(strings.Repeat("x", 2000))
	}
	room.handleBroadcast("latest")
	player := &Player{Principal: guest("Reader"), Outgoing: make(chan string, 1)}
	room.messageMu.Lock() // must not be needed to build the reply
	room.sendHistory(player, 100)
	room.messageMu.Unlock()
	history := <-player.Outgoing
	if len(history) > maxHistoryBytes+100 || !strings.HasSuffix(history, "[system]: latest\n") {
		t.Fatalf("history has %d bytes", len(history))
	}
}

func TestIncomingMessagesAreLimited(t *testing.T) {
	settings := fastSettings()
	settings.ReconnectGrace = time.Hour
	settings.RoundDuration = time.Hour
	room := newRunningRoom(t, &fakeLifecycle{}, settings)
	host, other := guest("Host"), guest("Other")
	url := newRoomServer(t, room, host, other)
	clients := map[string]*wsClient{"Host": dial(t, url, "Host")}
	clients["Host"].await("room_snapshot")
	clients["Other"] = dial(t, url, "Other")
	clients["Other"].await("Other joined the room")

	long := strings.Repeat("é", maxChatLength)
	clients["Host"].say(long + "é")
	clients["Host"].say("fake\n*** Other left the room ***")
	clients["Host"].say(long)
	clients["Other"].await("[Host]: fake *** Other left the room ***\n")
	clients["Other"].await("[Host]: " + long + "\n")
	clients["Host"].await("at most 500 characters")

	// A slow machine takes long enough for the limits to recover a little.
	started := time.Now()
	recovered := func(perSecond float64) int { return int(perSecond*time.Since(started).Seconds()) + 1 }
	for range 50 {
		clients["Other"].say("spam")
	}
	clients["Other"].await("too quickly")
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	drawer, guesser := roles(room, host, other)
	drawing, guessing := clients[drawer.DisplayName()], clients[guesser.DisplayName()]
	stroke := map[string]any{"from_x": 0, "from_y": 0, "to_x": 1, "to_y": 1, "color": "#000000", "brush_size": 0.01}
	invalid := map[string]any{"from_x": 0, "from_y": 0, "to_x": 9, "to_y": 1, "color": "#000000", "brush_size": 0.01}
	drawing.emit("draw_stroke", invalid)
	for range 600 {
		drawing.emit("draw_stroke", stroke)
	}
	// The answer to a command comes after the strokes. The spammer has to wait
	// until commands are accepted again.
	eventually(t, "the strokes are handled", func() bool {
		drawing.say("/players")
		time.Sleep(20 * time.Millisecond)
		return drawing.has("Users online")
	})
	guessing.await("draw_stroke")
	room.mu.Lock()
	strokes := slices.Clone(room.strokes)
	room.mu.Unlock()
	// The invalid stroke used one of the 240 that are accepted at once.
	if len(strokes) < 239 || len(strokes) > 240+recovered(120) || strokes[0].ToX != 1 {
		t.Fatalf("%d strokes were accepted", len(strokes))
	}
	clients["Other"].mu.Lock()
	notices, spam := 0, 0
	for _, message := range clients["Other"].messages {
		if strings.Contains(message, "too quickly") {
			notices++
		}
		if strings.Contains(message, "spam") {
			spam++
		}
	}
	clients["Other"].mu.Unlock()
	if notices > 1+recovered(1/chatNoticeInterval.Seconds()) || spam > 10+recovered(5) {
		t.Fatalf("got %d notices and %d of 50 spam messages", notices, spam)
	}

	// The handler closes the connection of a client that never stops.
	go func() {
		payload := []byte(`{"type":"unknown"}`)
		for guessing.conn.Write(t.Context(), websocket.MessageText, payload) == nil {
		}
	}()
	guessing.awaitClose(websocket.StatusPolicyViolation)
}

func TestLongestAllowedMessageFitsTheReadLimit(t *testing.T) {
	escaped := strings.Repeat(`\ud83c\udf55`, maxChatLength)
	if size := len(`{"type":"chat_message","data":"` + escaped + `"}`); size > maxIncomingBytes {
		t.Fatalf("a valid message can have %d bytes", size)
	}
}
