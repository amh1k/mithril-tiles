package realtime

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

func (r *Room) handleBroadcast(message string) {
	r.addToHistory(message, nil)

	r.mu.Lock()
	defer r.mu.Unlock()
	r.totalMessages++
	for _, player := range r.connectedPlayersLocked() {
		player.sendCounted(message)
	}
}

// pretendBroadcast shows a message to its author only. Everything the author can
// ask for afterwards looks as if everyone had received it.
func (r *Room) pretendBroadcast(author *Player, message string) {
	key := newPrincipalScoreKey(author.Principal)
	r.addToHistory(message, &key)

	r.mu.Lock()
	defer r.mu.Unlock()
	r.hiddenMessages[key]++
	author.sendCounted(message)
}

func (r *Room) addToHistory(message string, onlyFor *principalScoreKey) {
	r.messageMu.Lock()
	defer r.messageMu.Unlock()
	r.messages.Add(Message{
		ID:      r.nextMessageID,
		From:    systemName,
		Content: message,
		Channel: "global",
		onlyFor: onlyFor,
	})
	r.nextMessageID++
}

func (player *Player) sendCounted(message string) {
	if player.send(message) {
		player.Mu.Lock()
		player.MessagesSent++
		player.Mu.Unlock()
	}
}

// maxHistoryBytes bounds the reply to one small /history command.
const maxHistoryBytes = 16 << 10

// sendHistory sends the latest messages that fit, oldest first. The buffer has
// its own lock, so nothing else waits while the reply is built.
func (r *Room) sendHistory(player *Player, count int) {
	if player.Type == botPlayer {
		return
	}
	key := newPrincipalScoreKey(player.Principal)
	messages := slices.DeleteFunc(r.messages.Latest(r.messages.Capacity()), func(message Message) bool {
		return message.onlyFor != nil && *message.onlyFor != key
	})
	messages = messages[len(messages)-min(max(count, 0), len(messages)):]
	lines := make([]string, len(messages))
	size, first := 0, len(messages)
	for first > 0 {
		message := messages[first-1]
		line := fmt.Sprintf(" [%s]: %s\n", message.From, message.Content)
		if size += len(line); size > maxHistoryBytes {
			break
		}
		first--
		lines[first] = line
	}
	player.send("Recent messages:\n" + strings.Join(lines[first:], ""))
}

func (r *Room) sendUserList(player *Player) {
	r.mu.Lock()
	defer r.mu.Unlock()
	list := "Users online:\n"
	for _, p := range r.seatsLocked() {
		status := ""
		if p.disconnected {
			status = " (reconnecting)"
		} else if p.isInactive(1 * time.Minute) {
			status = " (idle)"
		}
		list += fmt.Sprintf("  - %s%s\n", p.name(), status)
	}
	list += fmt.Sprintf("\nTotal messages: %d\n", r.totalMessages+r.hiddenMessages[newPrincipalScoreKey(player.Principal)])
	list += fmt.Sprintf("Uptime: %s\n", time.Since(r.startTime).Round(time.Second))
	player.send(list)
}

// sendDrawerWordLocked tells the drawer, and nobody else, what to draw.
func (r *Room) sendDrawerWordLocked() {
	payload := struct {
		Type string `json:"type"`
		Data struct {
			Word        string `json:"word"`
			RoundNumber int    `json:"round_number"`
		} `json:"data"`
	}{
		Type: "drawer_word",
	}
	payload.Data.Word = r.currentWord
	payload.Data.RoundNumber = r.currentRoundNo

	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	r.currentDrawer.send(string(data))
}

func (r *Room) handleSnapshotRequest() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.broadcastSnapshotLocked()
}

// broadcastSnapshotLocked sends under the lock so that snapshots arrive in the
// order of the states they describe.
func (r *Room) broadcastSnapshotLocked() {
	snapshot := RoomSnapshot{
		Version:    1,
		RoomCode:   r.roomCode,
		GameState:  r.gameState,
		RoundState: r.RoundState,
		Players:    make([]RoomPlayer, 0, len(r.players)),
		Canvas:     RoomCanvasSnapshot{},
		ServerTime: time.Now().UTC(),
	}
	if r.HostPlayer != nil {
		snapshot.HostID = r.HostPlayer.Principal.ID()
	}
	for _, player := range r.seatsLocked() {
		key := newPrincipalScoreKey(player.Principal)
		snapshot.Players = append(snapshot.Players, RoomPlayer{
			ID:          player.Principal.ID(),
			Type:        string(player.Principal.Type),
			DisplayName: player.name(),
			AvatarURL:   playerAvatarURL(player.Principal),
			Score:       r.scores[key],
			TotalScore:  r.globalScores[key].Points,
			IsConnected: !player.disconnected,
		})
	}
	if r.gameID != uuid.Nil {
		snapshot.Game = &RoomGameSnapshot{
			ID:             r.gameID,
			WordPackID:     r.wordPackID,
			RoundNumber:    r.currentRoundNo,
			TotalRounds:    totalRounds,
			RoundStartedAt: r.roundStartedAt,
			RoundEndsAt:    r.roundStartedAt.Add(r.settings.RoundDuration),
		}
		if r.currentDrawer != nil {
			snapshot.Game.DrawerID = r.currentDrawer.Principal.ID()
		}
	}

	payload := struct {
		Type string       `json:"type"`
		Data RoomSnapshot `json:"data"`
	}{
		Type: "room_snapshot",
		Data: snapshot,
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	for _, player := range r.connectedPlayersLocked() {
		player.send(string(data))
	}
}

func playerAvatarURL(principal data.Principal) *string {
	switch {
	case principal.IsUser() && principal.User.AvatarURL != "":
		avatarURL := principal.User.AvatarURL
		return &avatarURL
	case principal.IsBot():
		return principal.BotProfile.AvatarURL
	default:
		return nil
	}
}

func (player *Player) markActive() {
	player.Mu.Lock()
	defer player.Mu.Unlock()
	player.LastActive = time.Now()
}
func (player *Player) isInactive(timeout time.Duration) bool {
	player.Mu.Lock()
	defer player.Mu.Unlock()
	return time.Since(player.LastActive) > timeout
}

func (r *Room) handleDrawStroke(stroke DrawStroke) {
	if r.recordStroke(stroke) {
		r.publishStrokeToGuessers(stroke)
	}
}

// recordStroke adds a stroke to the drawing and sends it to everyone but the
// drawer, who has already drawn it. Both happen under the lock, so a canvas_state
// contains exactly the strokes sent before it.
func (r *Room) recordStroke(stroke DrawStroke) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.RoundState != RoundStateStarted ||
		r.currentDrawer == nil ||
		r.currentDrawer.Principal.ID() != stroke.ActorID {
		return false
	}
	r.strokes = append(r.strokes, stroke)
	if len(r.strokes) > maxCanvasStrokes {
		r.strokes = r.strokes[len(r.strokes)-maxCanvasStrokes:]
	}
	message, err := drawStrokeMessage(stroke)
	if err != nil {
		return true
	}
	for _, player := range r.connectedPlayersLocked() {
		if !samePlayer(player, r.currentDrawer) {
			r.sendStrokeLocked(player, message)
		}
	}
	return true
}

func (r *Room) publishMaskedWordToGuessers(maskedWord string, roundNo int) {
	r.mu.Lock()
	if r.RoundState != RoundStateStarted || r.currentRoundNo != roundNo {
		r.mu.Unlock()
		return
	}
	gameID := r.gameID
	drawerID := uuid.Nil
	if r.currentDrawer != nil {
		drawerID = r.currentDrawer.Principal.ID()
	}
	runtimes := make(map[uuid.UUID]*BotRuntime, len(r.botRuntimes))
	for botID, runtime := range r.botRuntimes {
		runtimes[botID] = runtime
	}
	r.mu.Unlock()

	for botID, runtime := range runtimes {
		if botID == drawerID {
			continue
		}
		select {
		case runtime.events <- BotEvent{
			Metadata:   BotActionMetadata{GameID: gameID, RoundNo: roundNo, BotID: botID},
			Type:       botEventMaskedWord,
			MaskedWord: maskedWord,
		}:
		default:
		}
	}
}

func (r *Room) publishStrokeToGuessers(stroke DrawStroke) {
	r.mu.Lock()
	if r.RoundState != RoundStateStarted {
		r.mu.Unlock()
		return
	}
	gameID := r.gameID
	roundNo := r.currentRoundNo
	drawerID := uuid.Nil
	if r.currentDrawer != nil {
		drawerID = r.currentDrawer.Principal.ID()
	}
	runtimes := make(map[uuid.UUID]*BotRuntime, len(r.botRuntimes))
	for botID, runtime := range r.botRuntimes {
		runtimes[botID] = runtime
	}
	r.mu.Unlock()

	for botID, runtime := range runtimes {
		if botID == drawerID {
			continue
		}
		strokeCopy := stroke
		select {
		case runtime.events <- BotEvent{
			Metadata: BotActionMetadata{GameID: gameID, RoundNo: roundNo, BotID: botID},
			Type:     botEventStroke,
			Stroke:   &strokeCopy,
		}:
		default:
		}
	}
}
