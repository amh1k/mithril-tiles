package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand"
	"strings"
	"time"

	"mithrilTiles.abdulmoiz.net/internal/data"
)

// A game moves through these steps, each guarded by gameState and RoundState
// under r.mu so that a late timer or a repeated call has no effect:
//
//	handleStartGame -> completeGameStart -> beginRound -> endRound -> startRound -> beginRound ...
//	                                                               -> handleEndGame
//
// Any step that cannot continue calls abandonGame. Saves run without the lock.

const minPlayers = 2

func (r *Room) handleStartGame(command gameStartCommand) {
	r.mu.Lock()
	defer r.mu.Unlock()

	var err error
	switch {
	case r.gameState == GameStateStarting:
		err = ErrGameStartInProgress
	case r.gameState != GameStateIdle:
		err = ErrGameAlreadyStarted
	case len(r.connectedPlayersLocked()) < minPlayers:
		err = ErrNotEnoughPlayers
	case r.HostPlayer == nil || r.HostPlayer.Principal.ID() != command.request.RequestedBy:
		err = ErrOnlyHostCanStart
	}
	if err != nil {
		command.result <- GameStartResult{Err: err}
		return
	}

	r.gameState = GameStateStarting
	request := GamePersistenceRequest{
		GameID:           r.newGameID,
		RoomCode:         r.roomCode,
		WordPackID:       command.request.WordPackID,
		SettingsSnapshot: command.request.SettingsSnapshot,
		Host:             r.HostPlayer.Principal,
		Participants:     r.principalsLocked(),
		Drawer:           r.chooseDrawerLocked(),
		DurationSeconds:  r.settings.roundSeconds(),
	}
	r.broadcastSnapshotLocked()

	// Published before the check below, while a shutdown cancels before it looks
	// for this: one of the two always notices the other.
	saving := make(chan struct{})
	r.savingStart.Store(&saving)
	r.goSafe("game start", func() {
		defer close(saving)
		if r.ctx.Err() != nil {
			command.result <- GameStartResult{Err: ErrRoomClosed}
			return
		}
		// The save belongs to the room: the host closing the page must not undo it.
		ctx, cancel := context.WithTimeout(r.ctx, r.settings.StartTimeout)
		defer cancel()
		// Without a reply the game may be saved nevertheless. The next start then
		// replaces it, and a room that closes instead abandons it.
		r.savedGameID.Store(&request.GameID)
		var result *GamePersistenceResult
		err := r.persistWithin(ctx, "game start", func(ctx context.Context) (err error) {
			result, err = r.gameLifecycle.StartGame(ctx, request)
			return err
		})
		if err != nil {
			slog.Warn("game start failed", "room_code", r.roomCode, "error", err)
			r.mu.Lock()
			r.gameState = GameStateIdle
			r.watchEmptyLocked()
			r.broadcastSnapshotLocked()
			r.mu.Unlock()
			if r.ctx.Err() != nil {
				err = ErrRoomClosed
			}
			command.result <- GameStartResult{Err: err}
			return
		}
		if r.ctx.Err() != nil {
			command.result <- GameStartResult{Err: ErrRoomClosed}
			ctx, cancel := context.WithTimeout(context.Background(), r.settings.StartTimeout)
			defer cancel()
			r.abandonSavedGame(ctx)
			return
		}
		r.completeGameStart(request, result)
		command.result <- GameStartResult{
			Game:         result.Game,
			Participants: result.Participants,
			Round:        result.Round,
		}
	})
}

func (r *Room) completeGameStart(request GamePersistenceRequest, result *GamePersistenceResult) {
	r.mu.Lock()
	r.gameState = GameStateStarted
	r.gameID = result.Game.ID
	r.wordPackID = result.Game.WordPackID
	r.botVocabulary = result.BotVocabulary
	humansRemain := r.hasHumansLocked()
	r.mu.Unlock()

	if !humansRemain {
		r.goSafe("game abandon", func() { r.abandonGame(abandonedNoPlayers, GameStateStarted) })
		return
	}
	r.beginRound(result.Round.RoundNumber, request.Drawer, request.Participants, result.Word)
}

// beginRound makes a saved round live. Participants are the players recorded
// with it, and therefore the only ones who can score.
func (r *Room) beginRound(roundNumber int, drawer data.Principal, participants []data.Principal, word string) {
	r.mu.Lock()
	if r.gameState != GameStateStarted || r.RoundState == RoundStateStarted {
		r.mu.Unlock()
		return
	}
	r.scores = make(map[principalScoreKey]int, len(participants))
	for _, principal := range participants {
		key := newPrincipalScoreKey(principal)
		r.scores[key] = 0
		if _, exists := r.globalScores[key]; !exists {
			r.globalScores[key] = PlayerFinalScore{Principal: principal}
		}
	}
	r.correctGuesses = 0
	r.currentRoundNo = roundNumber
	r.currentWord = word
	r.lastHint = ""
	r.strokes = nil
	r.roundStartedAt = time.Now()
	r.RoundState = RoundStateStarted

	drawerKey := newPrincipalScoreKey(drawer)
	r.trackDrawers[drawerKey] = true
	r.currentDrawer = r.seatLocked(drawerKey)
	drawerLeft := r.currentDrawer == nil
	if drawerLeft {
		r.currentDrawer = &Player{Principal: drawer}
	}

	roundCtx, cancel := context.WithCancel(r.ctx)
	r.roundCancel = cancel
	r.roundTimer = r.afterSafe(r.settings.RoundDuration, "round timer", func() { r.endRound(roundNumber) })

	// The snapshot goes first: clients reset their round state on it.
	r.broadcastSnapshotLocked()
	r.sendDrawerWordLocked()
	r.mu.Unlock()

	r.startBotRuntimesForRound()
	r.goSafe("hints", func() { r.sendGuesserWord(word, roundNumber, roundCtx) })
	r.handleBroadcast(fmt.Sprintf("Round%d has started", roundNumber))
	if drawerLeft {
		r.goSafe("round end", func() { r.endRound(roundNumber) })
	}
}

// closeRound stops the round and settles its scores in one step, so a guess
// either counts for both the round and the total, or for neither.
func (r *Room) closeRound(roundNumber int) (RoundEndRequest, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.gameState != GameStateStarted ||
		r.RoundState != RoundStateStarted ||
		r.currentRoundNo != roundNumber {
		return RoundEndRequest{}, false
	}
	r.stopRoundLocked()

	var drawerKey principalScoreKey
	if r.currentDrawer != nil {
		drawerKey = newPrincipalScoreKey(r.currentDrawer.Principal)
		r.addPointsLocked(drawerKey, r.correctGuesses*2)
	}
	request := RoundEndRequest{
		GameID:      r.gameID,
		RoomCode:    r.roomCode,
		RoundNumber: roundNumber,
		EndedAt:     time.Now(),
		Scores:      make([]PlayerRoundScore, 0, len(r.scores)),
	}
	for key, points := range r.scores {
		request.Scores = append(request.Scores, PlayerRoundScore{
			Principal: r.globalScores[key].Principal,
			Points:    points,
			IsDrawer:  key == drawerKey,
		})
	}
	r.broadcastSnapshotLocked()
	return request, true
}

// stopRoundLocked closes the round to guesses, drawing, hints and its timer.
func (r *Room) stopRoundLocked() {
	r.RoundState = RoundStateIdle
	r.currentWord = ""
	if r.roundTimer != nil {
		r.roundTimer.Stop()
	}
	if r.roundCancel != nil {
		r.roundCancel()
	}
}

// endRound saves the round and carries the game on to the next round or its end.
func (r *Room) endRound(roundNumber int) {
	request, closed := r.closeRound(roundNumber)
	if !closed {
		return
	}
	r.stopBotRuntimes()

	err := r.persistWithRetry("round end", func(ctx context.Context) error {
		return r.gameLifecycle.EndRound(ctx, request)
	})
	if err != nil {
		r.failGame("round end", GameStateStarted, err)
		return
	}
	r.announce(fmt.Sprintf("Round%d has ended", roundNumber))

	if roundNumber >= totalRounds {
		r.handleEndGame()
		return
	}
	if r.sleep(r.settings.InterRoundPause) {
		r.startRound()
	}
}

func (r *Room) startRound() {
	request, ready := r.waitForNextRound()
	if !ready {
		return
	}
	var result *RoundStartResult
	err := r.persistWithRetry("round start", func(ctx context.Context) (err error) {
		result, err = r.gameLifecycle.StartRound(ctx, request)
		return err
	})
	if err != nil {
		r.failGame("round start", GameStateStarted, err)
		return
	}
	r.beginRound(request.RoundNumber, request.Drawer, request.Participants, result.Word)
}

// waitForNextRound plans the next round once enough players are connected. If
// they do not return within the grace period, it finishes the game instead.
func (r *Room) waitForNextRound() (RoundStartRequest, bool) {
	deadline := time.NewTimer(r.settings.ReconnectGrace)
	defer deadline.Stop()
	for {
		request, ready, active := r.planNextRound()
		if ready || !active {
			return request, ready
		}
		select {
		case <-r.seatChanged:
		case <-deadline.C:
			r.finishEarly()
			return RoundStartRequest{}, false
		case <-r.done:
			return RoundStartRequest{}, false
		}
	}
}

func (r *Room) planNextRound() (request RoundStartRequest, ready, active bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.gameState != GameStateStarted || r.RoundState == RoundStateStarted {
		return RoundStartRequest{}, false, false
	}
	if !r.canPlayLocked() {
		return RoundStartRequest{}, false, true
	}
	return RoundStartRequest{
		GameID:          r.gameID,
		RoomCode:        r.roomCode,
		RoundNumber:     r.currentRoundNo + 1,
		Drawer:          r.chooseDrawerLocked(),
		Participants:    r.principalsLocked(),
		DurationSeconds: r.settings.roundSeconds(),
	}, true, true
}

// canPlayLocked requires a human, because bots alone must not keep playing.
func (r *Room) canPlayLocked() bool {
	connected := r.connectedPlayersLocked()
	for _, player := range connected {
		if player.Type != botPlayer {
			return len(connected) >= minPlayers
		}
	}
	return false
}

// chooseDrawerLocked picks a connected player who has not drawn yet, starting
// over once everyone has. At least one player must be connected.
func (r *Room) chooseDrawerLocked() data.Principal {
	connected := r.connectedPlayersLocked()
	candidates := make([]*Player, 0, len(connected))
	for _, player := range connected {
		if !r.trackDrawers[newPrincipalScoreKey(player.Principal)] {
			candidates = append(candidates, player)
		}
	}
	if len(candidates) == 0 {
		clear(r.trackDrawers)
		candidates = connected
	}
	return candidates[rand.Intn(len(candidates))].Principal
}

func (r *Room) finishEarly() {
	r.mu.Lock()
	humansRemain := r.hasHumansLocked()
	r.mu.Unlock()
	if !humansRemain {
		r.abandonGame(abandonedNoPlayers, GameStateStarted)
		return
	}
	r.announce("Not enough players to continue. Ending the game early.")
	r.handleEndGame()
}

func (r *Room) handleGuess(command SubmitGuessCommand) {
	if command.handled != nil {
		defer close(command.handled)
	}
	guess := strings.TrimSpace(command.Text)
	if guess == "" || len(guess) > 4*maxChatLength {
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	isCurrent := command.currentRound || r.gameID == command.GameID && r.currentRoundNo == command.RoundNo
	if !isCurrent || r.RoundState != RoundStateStarted {
		return
	}
	var player *Player
	for _, candidate := range r.connectedPlayersLocked() {
		if candidate.Principal.ID() == command.ParticipantID {
			player = candidate
			break
		}
	}
	if player == nil {
		return
	}
	if samePlayer(r.currentDrawer, player) {
		player.send("You are the drawer! You cant guess!")
		return
	}
	// Someone who joined too late to score gets the same answer to every guess,
	// because any other would confirm the word.
	_, eligible := r.scores[newPrincipalScoreKey(player.Principal)]
	if !eligible || !isAnswer(guess, r.currentWord) {
		player.send("Wrong Guess")
		return
	}
	r.awardGuessLocked(player)
}

// awardGuessLocked expects a player who takes part in this round.
func (r *Room) awardGuessLocked(player *Player) {
	key := newPrincipalScoreKey(player.Principal)
	if r.scores[key] > 0 {
		player.send("You have already guessed brother")
		return
	}
	points := r.settings.pointsAfter(time.Since(r.roundStartedAt))
	r.addPointsLocked(key, points)
	r.correctGuesses++
	if runtime := r.botRuntimes[player.Principal.ID()]; runtime != nil && player.Type == botPlayer {
		runtime.cancel() // no more guesses, and no more AI calls for them
	}

	player.send("Correct Guess! Congrats")
	r.publishGuessResultLocked(player, points)
	r.broadcastSnapshotLocked()
}

// addPointsLocked adds to the round score and the game total of a participant.
func (r *Room) addPointsLocked(key principalScoreKey, points int) {
	if _, eligible := r.scores[key]; !eligible {
		return
	}
	r.scores[key] += points
	total := r.globalScores[key]
	total.Points += points
	r.globalScores[key] = total
}

func (r *Room) publishGuessResultLocked(player *Player, pointsAwarded int) {
	payload := struct {
		Type string `json:"type"`
		Data struct {
			ParticipantID string `json:"participant_id"`
			DisplayName   string `json:"display_name"`
			Correct       bool   `json:"correct"`
			PointsAwarded int    `json:"points_awarded"`
		} `json:"data"`
	}{
		Type: "guess_result",
	}
	payload.Data.ParticipantID = player.Principal.ID().String()
	payload.Data.DisplayName = player.name()
	payload.Data.Correct = true
	payload.Data.PointsAwarded = pointsAwarded

	encoded, err := json.Marshal(payload)
	if err != nil {
		return
	}
	for _, recipient := range r.connectedPlayersLocked() {
		recipient.send(string(encoded))
	}
}

func (r *Room) handleEndGame() {
	request, ok := r.beginEndGame()
	if !ok {
		return
	}
	r.stopBotRuntimes()

	if _, err := r.persistEndGame(request); err != nil {
		r.failGame("game end", GameStateEnding, err)
		return
	}
	r.mu.Lock()
	r.gameState = GameStateCompleted
	r.broadcastSnapshotLocked()
	r.mu.Unlock()
	r.announce("Game has ended")
	r.retire()
}

// beginEndGame moves the game to its ending state once, with its final scores.
func (r *Room) beginEndGame() (GameEndRequest, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.gameState != GameStateStarted {
		return GameEndRequest{}, false
	}
	r.gameState = GameStateEnding
	r.stopRoundLocked()
	return GameEndRequest{
		GameID:   r.gameID,
		RoomCode: r.roomCode,
		Scores:   r.finalScoresLocked(),
	}, true
}

// finalScoresLocked lists recorded participants only, see beginRound.
func (r *Room) finalScoresLocked() []PlayerFinalScore {
	scores := make([]PlayerFinalScore, 0, len(r.globalScores))
	for _, score := range r.globalScores {
		scores = append(scores, score)
	}
	return scores
}

const (
	abandonedNoPlayers  = "The game was abandoned because everyone left."
	abandonedSaveFailed = "The game could not be saved and has been abandoned."
)

func (r *Room) failGame(step string, from GameState, err error) {
	if errors.Is(err, ErrRoomClosed) {
		return
	}
	slog.Error("game step failed", "room_code", r.roomCode, "step", step, "error", err)
	r.abandonGame(abandonedSaveFailed, from)
}

// abandonGame ends a game that cannot be completed: it tells the players,
// closes the saved game as well as it can and frees the room. It does nothing if
// the game has moved on from the given state.
func (r *Room) abandonGame(reason string, from GameState) {
	r.mu.Lock()
	if r.gameState != from {
		r.mu.Unlock()
		return
	}
	r.gameState = GameStateAbandoned
	r.stopRoundLocked()
	request := GameAbandonRequest{GameID: r.gameID, RoomCode: r.roomCode}
	r.broadcastSnapshotLocked()
	r.mu.Unlock()

	r.stopBotRuntimes()
	r.announce(reason)
	err := r.persistWithRetry("game abandon", func(ctx context.Context) error {
		return r.gameLifecycle.AbandonGame(ctx, request)
	})
	if err != nil && !errors.Is(err, ErrRoomClosed) {
		slog.Error("could not mark game abandoned", "room_code", r.roomCode, "game_id", request.GameID, "error", err)
	}
	r.retire()
}

// abandonSavedGame closes the game of a room that stopped before its game did, if
// it was saved. It takes no lock and works on a closed room. Finished games are
// not affected.
func (r *Room) abandonSavedGame(ctx context.Context) {
	gameID := r.savedGameID.Load()
	if gameID == nil {
		return
	}
	err := r.gameLifecycle.AbandonGame(ctx, GameAbandonRequest{GameID: *gameID, RoomCode: r.roomCode})
	if err != nil {
		slog.Error("could not mark game abandoned", "room_code", r.roomCode, "game_id", *gameID, "error", err)
	}
}

// retire frees the room once players have had time to read the result.
func (r *Room) retire() {
	r.mu.Lock()
	humansRemain := r.hasHumansLocked()
	r.mu.Unlock()
	if humansRemain && !r.sleep(r.settings.FinishedRoomLinger) {
		return
	}
	if r.deleteRoom != nil {
		r.deleteRoom(r.roomCode)
	}
	r.close()
}

func (r *Room) persistEndGame(request GameEndRequest) (*GameEndResult, error) {
	var result *GameEndResult
	err := r.persistWithRetry("game end", func(ctx context.Context) (err error) {
		result, err = r.gameLifecycle.EndGame(ctx, request)
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

// persistWithRetry repeats only the save, so callers must settle room state
// before calling it. Every save it runs has to be idempotent.
func (r *Room) persistWithRetry(step string, save func(context.Context) error) error {
	return r.persistWithin(r.ctx, step, save)
}

// persistWithin is persistWithRetry for a ctx, derived from r.ctx, that may end
// before the attempts do.
func (r *Room) persistWithin(ctx context.Context, step string, save func(context.Context) error) error {
	policy := r.settings.SaveRetry.normalized()
	for attempt := 1; ; attempt++ {
		if r.ctx.Err() != nil {
			return ErrRoomClosed
		}
		attemptCtx, cancel := context.WithTimeout(ctx, policy.AttemptTimeout)
		err := save(attemptCtx)
		cancel()
		if err == nil {
			if attempt > 1 {
				slog.Info("save recovered", "room_code", r.roomCode, "step", step, "attempt", attempt)
			}
			return nil
		}
		if r.ctx.Err() != nil {
			return ErrRoomClosed
		}

		retryable := isRetryable(err)
		slog.Warn(
			"save attempt failed",
			"room_code", r.roomCode,
			"step", step,
			"attempt", attempt,
			"max_attempts", policy.MaxAttempts,
			"retryable", retryable,
			"error", err,
		)
		if !retryable {
			return err
		}
		if attempt == policy.MaxAttempts || !sleepWithin(ctx, policy.backoffAfter(attempt)) {
			if r.ctx.Err() != nil {
				return ErrRoomClosed
			}
			return fmt.Errorf("%w after %d attempts: %w", ErrSaveRetriesExhausted, attempt, err)
		}
	}
}

// isRetryable reports whether a failed save might succeed, or turn out to have
// succeeded, when it is repeated.
func isRetryable(err error) bool {
	for _, refusal := range []error{ErrSaveNotRetryable, ErrWordPackUnavailable, ErrInvalidSettings, ErrRoomCodeUsed} {
		if errors.Is(err, refusal) {
			return false
		}
	}
	return true
}

// announce posts a system message from outside the room loop.
func (r *Room) announce(message string) {
	select {
	case r.broadcast <- message:
	case <-r.done:
	}
}

// sleep waits for the duration and reports false if the room closed meanwhile.
func (r *Room) sleep(duration time.Duration) bool {
	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-timer.C:
		return true
	case <-r.done:
		return false
	}
}

// sleepWithin waits for the duration and reports false if ctx ended meanwhile.
func sleepWithin(ctx context.Context, duration time.Duration) bool {
	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-timer.C:
		return ctx.Err() == nil
	case <-ctx.Done():
		return false
	}
}
