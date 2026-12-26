package realtime

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"maps"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

var updateContract = flag.Bool("update-contract", false, "write what the server sends to the contract directory")

// contractViews holds what each player receives from joining to the end of the
// game: text as a string, everything else as the JSON value itself.
type contractViews map[string][]json.RawMessage

func (v contractViews) String() string {
	var file strings.Builder
	file.WriteString("{\n")
	for i, player := range slices.Sorted(maps.Keys(v)) {
		if i > 0 {
			file.WriteString(",\n")
		}
		fmt.Fprintf(&file, "  %q: [\n    %s\n  ]", player, bytes.Join(slices.Collect(func(yield func([]byte) bool) {
			for _, message := range v[player] {
				if !yield(message) {
					return
				}
			}
		}), []byte(",\n    ")))
	}
	file.WriteString("\n}\n")
	return file.String()
}

// TestServerMessagesContract records a whole game as three players see it, and
// compares it with contract/server_messages.json. The website's tests read the
// same file, so neither side can change a message alone. After an intended
// change, write the file again and run the tests of the website:
//
//	go test ./internal/realtime -run TestServerMessagesContract -update-contract
func TestServerMessagesContract(t *testing.T) {
	// The room picks drawers and revealed letters by chance. Play until the host
	// draws first, the guesser second, and every hint shows the first letter.
	var views contractViews
	for attempt := 0; views == nil; attempt++ {
		if attempt == 1000 {
			t.Fatal("the game never took the turn that the file describes")
		}
		synctest.Test(t, func(t *testing.T) { views = playContractGame(t) })
	}
	got := views.String()

	const path = "../../contract/server_messages.json"
	if *updateContract {
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	gotLines, wantLines := strings.Split(got, "\n"), strings.Split(string(want), "\n")
	for i, line := range gotLines {
		if i >= len(wantLines) || line != wantLines[i] {
			t.Fatalf("the server does not send what %s says from line %d on\n got: %s\nwant: %s",
				path, i+1, line, strings.Join(wantLines[min(i, len(wantLines)):min(i+1, len(wantLines))], ""))
		}
	}
	if len(wantLines) > len(gotLines) {
		t.Fatalf("the server does not send the last lines of %s", path)
	}
}

func contractID(number byte) uuid.UUID {
	return uuid.UUID{0: 0xc0, 6: 0x40, 8: 0x80, 15: number}
}

// playContractGame returns nil if chance took another turn than the file.
func playContractGame(t *testing.T) contractViews {
	host := *data.NewUserPrincipal(&data.User{
		ID: contractID(1), DisplayName: "Host", AvatarURL: "https://example.com/host.png",
	})
	guesser := *data.NewGuestPrincipal(&data.GuestSession{ID: contractID(2), DisplayName: "Guesser"})
	late := *data.NewGuestPrincipal(&data.GuestSession{ID: contractID(3), DisplayName: "Late"})

	room, err := NewRoom("CONTRACT", contractLifecycle{&fakeLifecycle{}}, func(string) {})
	if err != nil {
		t.Fatal(err)
	}
	room.newGameID = contractID(10)
	go room.Run()
	defer func() {
		room.close()
		synctest.Wait()
	}()

	players := []*Player{join(t, room, host), join(t, room, guesser)}
	result := make(chan error, 1)
	room.addBot <- AddBotCommand{
		RequestedBy: host.ID(), Result: result,
		Profile: data.BotProfile{ID: contractID(4), Name: "Bot", Difficulty: "easy", IsActive: true},
	}
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	room.chat <- ChatMessage{from: players[1], text: "hello"}
	synctest.Wait()
	if _, err := room.StartGame(t.Context(), GameStartRequest{RequestedBy: host.ID(), WordPackID: contractID(11)}); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	if drawer, _ := roles(room, host, guesser); drawer.ID() != host.ID() {
		return nil
	}

	time.Sleep(5 * time.Second)
	for _, stroke := range []DrawStroke{
		{FromX: 0, FromY: 0.5, ToX: 0.123456789, ToY: 1, Color: "#111827", BrushSize: 0.01},
		{FromX: 0.5, FromY: 0.25, ToX: 0.75, ToY: 0.125, Color: "#C0392B", BrushSize: 0.02},
	} {
		stroke.ActorID, stroke.From, stroke.RoomCode = host.ID(), host.DisplayName(), room.roomCode
		room.drawStroke <- stroke
	}
	synctest.Wait()
	players = append(players, join(t, room, late))
	time.Sleep(30 * time.Second)
	synctest.Wait()
	room.chat <- ChatMessage{from: players[1], text: "wrong"}
	synctest.Wait()
	room.guess(t, guesser, "ox")
	synctest.Wait()
	room.directMessage <- DirectMessage{from: players[2], text: "Guesser well done"}
	synctest.Wait()
	time.Sleep(time.Minute)
	synctest.Wait()
	if !room.inspect(func() bool { return room.currentRoundNo == 2 && samePlayer(players[1], room.currentDrawer) }) {
		return nil
	}
	time.Sleep(3 * time.Minute)
	synctest.Wait()

	views := contractViews{}
	for i, name := range []string{"first_drawer", "guesser", "late_joiner"} {
		for len(players[i].Outgoing) > 0 {
			message := inUTC(<-players[i].Outgoing)
			if strings.Contains(message, `"_x"`) {
				return nil
			}
			if !strings.HasPrefix(message, "{") {
				encoded, err := json.Marshal(message)
				if err != nil {
					t.Fatal(err)
				}
				message = string(encoded)
			}
			views[name] = append(views[name], json.RawMessage(message))
		}
	}
	return views
}

// contractLifecycle uses a word of two letters, of which a hint shows one. Like a
// real database it takes a moment, which settles the order of the messages that
// the room sends before and after saving.
type contractLifecycle struct{ *fakeLifecycle }

func (l contractLifecycle) StartGame(ctx context.Context, request GamePersistenceRequest) (*GamePersistenceResult, error) {
	time.Sleep(contractSaveTime)
	result, err := l.fakeLifecycle.StartGame(ctx, request)
	if err == nil {
		result.Word = "ox"
	}
	return result, err
}

func (l contractLifecycle) StartRound(ctx context.Context, request RoundStartRequest) (*RoundStartResult, error) {
	time.Sleep(contractSaveTime)
	result, err := l.fakeLifecycle.StartRound(ctx, request)
	if err == nil {
		result.Word = "ox"
	}
	return result, err
}

func (l contractLifecycle) EndRound(ctx context.Context, request RoundEndRequest) error {
	time.Sleep(contractSaveTime)
	return l.fakeLifecycle.EndRound(ctx, request)
}

func (l contractLifecycle) EndGame(ctx context.Context, request GameEndRequest) (*GameEndResult, error) {
	time.Sleep(contractSaveTime)
	return l.fakeLifecycle.EndGame(ctx, request)
}

const contractSaveTime = 10 * time.Millisecond

var localTime = regexp.MustCompile(`"\d{4}-\d\d-\d\dT[^"]*"`)

// inUTC makes messages independent of the time zone of the computer.
func inUTC(message string) string {
	return localTime.ReplaceAllStringFunc(message, func(quoted string) string {
		parsed, err := time.Parse(time.RFC3339Nano, strings.Trim(quoted, `"`))
		if err != nil {
			return quoted
		}
		return `"` + parsed.UTC().Format(time.RFC3339Nano) + `"`
	})
}

// TestClientMessagesContract sends what the website sends over a real connection.
// The tests of the website write that to contract/client_messages.json.
func TestClientMessagesContract(t *testing.T) {
	content, err := os.ReadFile("../../contract/client_messages.json")
	if err != nil {
		t.Fatal(err)
	}
	var messages map[string]json.RawMessage
	if err := json.Unmarshal(content, &messages); err != nil {
		t.Fatal(err)
	}
	host, other := guest("Host"), guest("Other")
	room := newRunningRoom(t, &fakeLifecycle{}, untimedSettings())
	url := newRoomServer(t, room, host, other)
	clients := map[string]*wsClient{"Host": dial(t, url, "Host")}
	clients["Host"].await("Host joined")
	clients["Other"] = dial(t, url, "Other")
	clients["Other"].await("Other joined")
	send := func(client *wsClient, name string) {
		t.Helper()
		message, exists := messages[name]
		if !exists {
			t.Fatalf("the file has no message %q", name)
		}
		if err := client.conn.Write(t.Context(), websocket.MessageText, message); err != nil {
			t.Fatal(err)
		}
	}

	send(clients["Host"], "chat")
	clients["Other"].await("[Host]: hello")
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	waitForRound(t, room, 1)
	drawer, guesser := roles(room, host, other)
	send(clients[drawer.DisplayName()], "draw_stroke")
	stroke := clients[guesser.DisplayName()].await(`"type":"draw_stroke"`)
	for _, value := range []string{`"from_x":0.25`, `"from_y":0.5`, `"to_x":0.75`, `"to_y":1`, `"color":"#111827"`, `"brush_size":0.01`} {
		if !strings.Contains(stroke, value) {
			t.Errorf("the stroke arrived without %s: %s", value, stroke)
		}
	}
	send(clients[guesser.DisplayName()], "leave")
	clients[guesser.DisplayName()].awaitClose(closePlayerQuit)
	if len(messages) != 3 {
		t.Errorf("the website sends %d kinds of messages, but this test knows 3", len(messages))
	}
}
