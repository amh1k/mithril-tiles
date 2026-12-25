package realtime

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

func (r *Room) handleBroadcast(message string) {
	from := "system"
	actualContent := message
	r.messageMu.Lock()
	msg := Message{
		ID:      r.nextMessageID,
		From:    from,
		Content: actualContent,
		Channel: "global",
	}
	r.nextMessageID++
	r.messages.Add(msg)
	r.messageMu.Unlock()
	r.mu.Lock()
	players := r.connectedPlayersLocked()
	r.totalMessages++
	r.mu.Unlock()
	for _, player := range players {
		if player.Type == botPlayer {
			// logic here for sending data to the bot
			continue
		}
		select {
		case player.Outgoing <- message:
			player.Mu.Lock()
			player.MessagesSent++
			player.Mu.Unlock()
		default:
			fmt.Printf("Skipped %s (channel full)\n", player.Principal.DisplayName())
		}
	}
}

func (r *Room) sendHistory(player *Player, count int) {
	if player.Conn == nil && player.Type == botPlayer {
		return
	}
	r.messageMu.Lock()
	defer r.messageMu.Unlock()
	messages := r.messages.Latest(count)
	historyMsg := "Recent messages:\n"
	for _, msg := range messages {
		historyMsg += fmt.Sprintf(" [%s]: %s\n", msg.From, msg.Content)
	}
	select {
	case player.Outgoing <- historyMsg:
	default:
	}

}
func (r *Room) sendUserList(player *Player) {
	if player.Conn == nil && player.Type == botPlayer {
		return
	}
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
		list += fmt.Sprintf("  - %s%s\n", p.Principal.DisplayName(), status)
	}
	list += fmt.Sprintf("\nTotal messages: %d\n", r.totalMessages)
	list += fmt.Sprintf("Uptime: %s\n", time.Since(r.startTime).Round(time.Second))

	select {
	case player.Outgoing <- list:
	default:
	}

}

func (r *Room) handleDirectMessage(dm DirectMessage) {
	if dm.toClient.Type == botPlayer && dm.toClient.Conn == nil {
		// have to handle direct message to bot
	}
	select {
	case dm.toClient.Outgoing <- dm.message:
		dm.toClient.Mu.Lock()
		dm.toClient.MessagesSent++
		dm.toClient.Mu.Unlock()
	default:
		fmt.Printf("Couldn't deliver DM to %s\n", dm.toClient.Principal.DisplayName())
	}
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
			DisplayName: player.Principal.DisplayName(),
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

// send queues a message without blocking and reports whether it was queued.
// Bots have no connection and receive nothing.
func (player *Player) send(message string) bool {
	if player.Type == botPlayer {
		return false
	}
	select {
	case player.Outgoing <- message:
		return true
	default:
		return false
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

func (r *Room) findPlayerByUsername(username string) (*Player, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, player := range r.connectedPlayersLocked() {
		if player.Principal.DisplayName() == username {
			return player, nil
		}

	}
	err := fmt.Errorf("Username not found")
	return nil, err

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
	r.mu.Lock()
	accepted := r.RoundState == RoundStateStarted &&
		r.currentDrawer != nil &&
		r.currentDrawer.Principal.ID() == stroke.ActorID
	if accepted {
		r.strokes = append(r.strokes, stroke)
		if len(r.strokes) > maxCanvasStrokes {
			r.strokes = r.strokes[len(r.strokes)-maxCanvasStrokes:]
		}
	}
	r.mu.Unlock()

	if accepted {
		r.broadcastStroke(stroke)
	}
}

func (r *Room) broadcastStroke(stroke DrawStroke) {
	payload := struct {
		Type string     `json:"type"`
		Data DrawStroke `json:"data"`
	}{
		Type: "draw_stroke",
		Data: stroke,
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	r.mu.Lock()

	players := r.connectedPlayersLocked()
	r.mu.Unlock()
	for _, player := range players {
		select {
		case player.Outgoing <- string(data):
		default:

		}
	}
	r.publishStrokeToGuessers(stroke)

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

func (r *Room) canJoin() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.players) >= 5 {
		return false
	}

	return true

}
