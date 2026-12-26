package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"mithrilTiles.abdulmoiz.net/internal/data"
	"mithrilTiles.abdulmoiz.net/internal/realtime"
)

type gameLifecycleService struct {
	models data.Models
}

// maxBotVocabulary bounds what a room keeps in memory for its bots.
const maxBotVocabulary = 1000

func newGameLifecycleService(models data.Models) *gameLifecycleService {
	return &gameLifecycleService{models: models}
}

func (s *gameLifecycleService) StartGame(
	ctx context.Context,
	request realtime.GamePersistenceRequest,
) (*realtime.GamePersistenceResult, error) {
	if request.GameID == uuid.Nil {
		return nil, nonRetryableError("game ID is required")
	}
	if request.RoomCode == "" {
		return nil, nonRetryableError("room code is required")
	}
	if request.WordPackID == uuid.Nil {
		return nil, nonRetryableError("word pack is required")
	}
	if request.Host.ID() == uuid.Nil {
		return nil, nonRetryableError("host is required")
	}
	if request.Drawer.ID() == uuid.Nil {
		return nil, nonRetryableError("drawer is required")
	}
	if len(request.Participants) < 2 {
		return nil, nonRetryableError("at least two participants are required")
	}
	if request.DurationSeconds <= 0 {
		return nil, nonRetryableError("round duration must be positive")
	}
	if len(request.SettingsSnapshot) == 0 {
		request.SettingsSnapshot = json.RawMessage(`{}`)
	}

	tx, err := s.models.BeginTransaction(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin game-start transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	packActive, err := s.models.Words.IsPackActiveWithTx(ctx, tx, request.WordPackID)
	if err != nil {
		return nil, fmt.Errorf("check word pack: %w", err)
	}
	if !packActive {
		return nil, realtime.ErrWordPackUnavailable
	}
	word, err := s.models.Words.GetRandomForGameWithTx(
		ctx,
		tx,
		request.WordPackID,
		uuid.Nil,
	)
	if errors.Is(err, data.ErrRecordNotFound) {
		return nil, realtime.ErrWordPackUnavailable
	}
	if err != nil {
		return nil, fmt.Errorf("select first-round word: %w", err)
	}
	var botVocabulary []string
	if slices.ContainsFunc(request.Participants, func(p data.Principal) bool { return p.IsBot() }) {
		botVocabulary, err = s.models.Words.GetTextsWithTx(ctx, tx, request.WordPackID, maxBotVocabulary)
		if err != nil {
			return nil, fmt.Errorf("select words for bots: %w", err)
		}
	}

	// An earlier attempt may have been saved although its reply was lost. No
	// player has seen it, and the players may have changed since, so start afresh.
	if err := s.models.Games.DeleteStartedWithTx(ctx, tx, request.GameID, request.RoomCode); err != nil {
		return nil, fmt.Errorf("replace unseen game: %w", err)
	}

	startedAt := time.Now()
	hostParticipantID := uuid.New()
	game := &data.Game{
		ID:                request.GameID,
		RoomCode:          request.RoomCode,
		HostParticipantID: hostParticipantID,
		WordPackID:        request.WordPackID,
		Status:            "started",
		SettingsSnapshot:  request.SettingsSnapshot,
		StartedAt:         startedAt,
	}
	game, err = s.models.Games.InsertWithTx(ctx, tx, game)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && strings.HasPrefix(pgErr.Code, "22") {
		// The settings are the only free-form value of a game.
		return nil, fmt.Errorf("%w: %w", realtime.ErrInvalidSettings, err)
	}
	if pgErr != nil && pgErr.ConstraintName == "games_one_active_per_room_key" {
		return nil, fmt.Errorf("%w: %w", realtime.ErrRoomCodeUsed, err)
	}
	if err != nil {
		// Not final, even if the ID exists: a slow earlier attempt may just have
		// been committed, and the next attempt replaces it.
		return nil, fmt.Errorf("insert game: %w", err)
	}

	participants := make([]*data.GameParticipant, 0, len(request.Participants))
	var drawerParticipantID uuid.UUID
	hostFound := false
	for i := range request.Participants {
		principal := &request.Participants[i]
		isHost := samePrincipal(*principal, request.Host)
		participantID := uuid.New()
		if isHost {
			participantID = hostParticipantID
			hostFound = true
		}
		if samePrincipal(*principal, request.Drawer) {
			drawerParticipantID = participantID
		}

		participant := &data.GameParticipant{
			ID:                  participantID,
			GameID:              game.ID,
			DisplayNameSnapshot: principal.DisplayName(),
			IsHost:              isHost,
			JoinedAt:            startedAt,
		}
		participant, err = s.models.GameParticipants.InsertPrincipalWithTx(
			ctx,
			tx,
			participant,
			principal,
		)
		if err != nil {
			return nil, classifyPersistenceError("insert game participant", err)
		}
		participants = append(participants, participant)
	}

	if !hostFound {
		return nil, nonRetryableError("host is not present in participants")
	}
	if drawerParticipantID == uuid.Nil {
		return nil, nonRetryableError("drawer is not present in participants")
	}

	gameRound := &data.GameRound{
		GameID:              game.ID,
		RoundNumber:         1,
		DrawerParticipantID: drawerParticipantID,
		WordID:              word.ID,
		WordTextSnapshot:    word.Text,
		Status:              "started",
		DurationSeconds:     request.DurationSeconds,
		StartedAt:           startedAt,
	}
	gameRound, err = s.models.GameRounds.InsertWithTx(ctx, tx, gameRound)
	if err != nil {
		return nil, classifyPersistenceError("insert first game round", err)
	}

	if err = tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit game-start transaction: %w", err)
	}

	return &realtime.GamePersistenceResult{
		Game:          game,
		Participants:  participants,
		Round:         gameRound,
		Word:          word.Text,
		BotVocabulary: botVocabulary,
	}, nil
}

func samePrincipal(a, b data.Principal) bool {
	return a.Type == b.Type && a.ID() != uuid.Nil && a.ID() == b.ID()
}

func (s *gameLifecycleService) StartRound(
	ctx context.Context,
	request realtime.RoundStartRequest,
) (*realtime.RoundStartResult, error) {
	tx, err := s.models.BeginTransaction(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin round-start transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	game, err := s.lockStartedGame(ctx, tx, request.GameID, request.RoomCode)
	if err != nil {
		return nil, err
	}

	// An earlier attempt may have been saved although its reply was lost.
	existing, err := s.models.GameRounds.GetForUpdateWithTx(ctx, tx, game.ID, request.RoundNumber)
	if err == nil {
		if existing.Status != "started" {
			return nil, nonRetryableError(
				"round %d is already in status %q",
				request.RoundNumber,
				existing.Status,
			)
		}
		return &realtime.RoundStartResult{
			Word:      existing.WordTextSnapshot,
			StartedAt: existing.StartedAt,
		}, nil
	}
	if !errors.Is(err, data.ErrRecordNotFound) {
		return nil, classifyPersistenceError("find game round", err)
	}

	startedAt := time.Now()
	for i := range request.Participants {
		principal := &request.Participants[i]
		_, err = s.models.GameParticipants.GetIDForPrincipal(
			ctx,
			tx,
			game.ID,
			principal,
		)
		if err == nil {
			continue
		}
		if !errors.Is(err, data.ErrRecordNotFound) {
			return nil, classifyPersistenceError("find game participant", err)
		}

		participant := &data.GameParticipant{
			ID:                  uuid.New(),
			GameID:              game.ID,
			DisplayNameSnapshot: principal.DisplayName(),
			JoinedAt:            startedAt,
		}
		_, err = s.models.GameParticipants.InsertPrincipalWithTx(
			ctx,
			tx,
			participant,
			principal,
		)
		if err != nil {
			return nil, classifyPersistenceError("insert game participant", err)
		}
	}

	drawerParticipantID, err := s.models.GameParticipants.GetIDForPrincipal(
		ctx,
		tx,
		game.ID,
		&request.Drawer,
	)
	if err != nil {
		return nil, classifyPersistenceError("resolve drawer participant", err)
	}

	word, err := s.models.Words.GetRandomForGameWithTx(
		ctx,
		tx,
		game.WordPackID,
		game.ID,
	)
	if err != nil {
		if errors.Is(err, data.ErrRecordNotFound) {
			return nil, nonRetryableError("word pack %s has no words", game.WordPackID)
		}
		return nil, classifyPersistenceError("select round word", err)
	}

	gameRound := &data.GameRound{
		GameID:              game.ID,
		RoundNumber:         request.RoundNumber,
		DrawerParticipantID: drawerParticipantID,
		WordID:              word.ID,
		WordTextSnapshot:    word.Text,
		Status:              "started",
		DurationSeconds:     request.DurationSeconds,
		StartedAt:           startedAt,
	}
	_, err = s.models.GameRounds.InsertWithTx(ctx, tx, gameRound)
	if err != nil {
		return nil, classifyPersistenceError("insert game round", err)
	}

	if err = tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit round-start transaction: %w", err)
	}

	return &realtime.RoundStartResult{
		Word:      word.Text,
		StartedAt: startedAt,
	}, nil
}

func (s *gameLifecycleService) EndRound(
	ctx context.Context,
	request realtime.RoundEndRequest,
) error {
	tx, err := s.models.BeginTransaction(ctx)
	if err != nil {
		return fmt.Errorf("begin round-end transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	endedAt := request.EndedAt
	if endedAt.IsZero() {
		endedAt = time.Now()
	}

	game, err := s.lockGame(ctx, tx, request.GameID, request.RoomCode)
	if err != nil {
		return err
	}
	gameRound, err := s.models.GameRounds.GetForUpdateWithTx(ctx, tx, game.ID, request.RoundNumber)
	if err != nil {
		if errors.Is(err, data.ErrRecordNotFound) {
			return nonRetryableError("round %d was never started", request.RoundNumber)
		}
		return classifyPersistenceError("find round to end", err)
	}
	switch gameRound.Status {
	case "started":
	case "completed":
		// The scores were saved in the same transaction as the status.
		return nil
	default:
		return nonRetryableError(
			"cannot end round %d in status %q",
			request.RoundNumber,
			gameRound.Status,
		)
	}
	if err := s.models.GameRounds.CompleteWithTx(ctx, tx, gameRound.ID, endedAt); err != nil {
		return classifyPersistenceError("complete round", err)
	}

	for i := range request.Scores {
		score := &request.Scores[i]
		if score.Points == 0 {
			// Every row states a reason for points, and there were none.
			continue
		}
		participantID, err := s.models.GameParticipants.GetIDForPrincipal(
			ctx,
			tx,
			gameRound.GameID,
			&score.Principal,
		)
		if errors.Is(err, data.ErrRecordNotFound) {
			logSkippedScore("round", game.ID, score.Principal)
			continue
		}
		if err != nil {
			return classifyPersistenceError("resolve score participant", err)
		}

		reason := "correct_guess"
		if score.IsDrawer {
			reason = "drawer_bonus"
		}
		roundScore := &data.RoundScore{
			RoundID:       gameRound.ID,
			ParticipantID: participantID,
			PointsEarned:  score.Points,
			ScoreReason:   reason,
			AwardedAt:     endedAt,
		}
		_, err = s.models.RoundScores.InsertWithTx(ctx, tx, roundScore)
		if err != nil {
			return classifyPersistenceError("insert round score", err)
		}
	}

	if err = tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit round-end transaction: %w", err)
	}

	return nil
}

func (s *gameLifecycleService) EndGame(
	ctx context.Context,
	request realtime.GameEndRequest,
) (*realtime.GameEndResult, error) {
	if request.GameID == uuid.Nil {
		return nil, nonRetryableError("game ID is required")
	}
	if request.RoomCode == "" {
		return nil, nonRetryableError("room code is required")
	}
	if len(request.Scores) == 0 {
		return nil, nonRetryableError("at least one final score is required")
	}
	seenPrincipals := make(map[string]struct{}, len(request.Scores))
	for i := range request.Scores {
		principal := request.Scores[i].Principal
		if principal.ID() == uuid.Nil {
			return nil, nonRetryableError(
				"final score %d has an invalid principal",
				i,
			)
		}
		key := fmt.Sprintf("%s:%s", principal.Type, principal.ID())
		if _, exists := seenPrincipals[key]; exists {
			return nil, nonRetryableError(
				"duplicate final score for principal %s",
				key,
			)
		}
		seenPrincipals[key] = struct{}{}
	}

	tx, err := s.models.BeginTransaction(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin game-end transaction: %w", err)
	}
	defer tx.Rollback(ctx)
	game, err := s.lockGame(ctx, tx, request.GameID, request.RoomCode)
	if err != nil {
		return nil, err
	}
	if game.Status == "completed" {
		finalScores, err := s.models.GameFinalScores.GetAllForGameWithTx(ctx, tx, game.ID)
		if err != nil {
			return nil, classifyPersistenceError(
				"get completed game final scores",
				err,
			)
		}
		if len(finalScores) == 0 {
			return nil, nonRetryableError(
				"completed game %s has no final scores",
				game.ID,
			)
		}
		return &realtime.GameEndResult{
			GameID:      game.ID,
			FinalScores: finalScores,
		}, nil
	}
	if game.Status != "started" {
		return nil, nonRetryableError(
			"cannot complete game in status %q",
			game.Status,
		)
	}

	finalScores := make([]*data.GameFinalScore, 0, len(request.Scores))
	for i := range request.Scores {
		score := &request.Scores[i]
		participantID, err := s.models.GameParticipants.GetIDForPrincipal(
			ctx,
			tx,
			game.ID,
			&score.Principal,
		)
		if err != nil {
			if errors.Is(err, data.ErrRecordNotFound) {
				// One stray score must not cost everyone else the game.
				logSkippedScore("final", game.ID, score.Principal)
				continue
			}
			return nil, classifyPersistenceError(
				"resolve final-score participant",
				err,
			)
		}

		finalScores = append(finalScores, &data.GameFinalScore{
			GameID:        game.ID,
			ParticipantID: participantID,
			FinalScore:    score.Points,
		})
	}
	if len(finalScores) == 0 {
		return nil, nonRetryableError("no final score belongs to a participant of game %s", game.ID)
	}

	rankFinalScores(finalScores)
	finalScores, err = s.models.GameFinalScores.InsertManyWithTx(
		ctx,
		tx,
		finalScores,
	)
	if err != nil {
		return nil, classifyPersistenceError("insert game final scores", err)
	}

	endedAt := time.Now()
	game, err = s.models.Games.CompleteWithTx(ctx, tx, game.ID, endedAt)
	if err != nil {
		if errors.Is(err, data.ErrRecordNotFound) {
			return nil, nonRetryableError(
				"game %s is no longer startable",
				game.ID,
			)
		}
		return nil, classifyPersistenceError("complete game", err)
	}

	if err = tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit game-end transaction: %w", err)
	}

	return &realtime.GameEndResult{
		GameID:      game.ID,
		FinalScores: finalScores,
	}, nil
}

// rankFinalScores sorts the scores as they are read back later, and ranks them.
// Equal points share a rank, and the ranks after a tie are skipped (1, 1, 3).
// Everybody with the most points wins, unless nobody has any.
func rankFinalScores(scores []*data.GameFinalScore) {
	slices.SortFunc(scores, func(a, b *data.GameFinalScore) int {
		return cmp.Or(
			cmp.Compare(b.FinalScore, a.FinalScore),
			bytes.Compare(a.ParticipantID[:], b.ParticipantID[:]),
		)
	})
	for i, score := range scores {
		score.FinalRank = i + 1
		if i > 0 && score.FinalScore == scores[i-1].FinalScore {
			score.FinalRank = scores[i-1].FinalRank
		}
		score.IsWinner = score.FinalRank == 1 && score.FinalScore > 0
	}
}

func (s *gameLifecycleService) AbandonGame(
	ctx context.Context,
	request realtime.GameAbandonRequest,
) error {
	tx, err := s.models.BeginTransaction(ctx)
	if err != nil {
		return fmt.Errorf("begin game-abandon transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	game, err := s.lockGame(ctx, tx, request.GameID, request.RoomCode)
	if errors.Is(err, data.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if game.Status != "started" {
		return nil
	}
	endedAt := time.Now()
	if err := s.models.GameRounds.AbandonActiveForGameWithTx(ctx, tx, game.ID, endedAt); err != nil {
		return classifyPersistenceError("abandon active round", err)
	}
	if err := s.models.Games.AbandonWithTx(ctx, tx, game.ID, endedAt); err != nil {
		return classifyPersistenceError("abandon game", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit game-abandon transaction: %w", err)
	}
	return nil
}

// lockGame locks the game row, so saves of one game never overlap.
func (s *gameLifecycleService) lockGame(
	ctx context.Context,
	tx pgx.Tx,
	gameID uuid.UUID,
	roomCode string,
) (*data.Game, error) {
	game, err := s.models.Games.GetByIDForUpdate(ctx, tx, gameID)
	if err != nil {
		if errors.Is(err, data.ErrRecordNotFound) {
			return nil, fmt.Errorf("%w: game %s: %w", realtime.ErrSaveNotRetryable, gameID, err)
		}
		return nil, classifyPersistenceError("get game for update", err)
	}
	if game.RoomCode != roomCode {
		return nil, nonRetryableError("game does not belong to room %q", roomCode)
	}
	return game, nil
}

func (s *gameLifecycleService) lockStartedGame(
	ctx context.Context,
	tx pgx.Tx,
	gameID uuid.UUID,
	roomCode string,
) (*data.Game, error) {
	game, err := s.lockGame(ctx, tx, gameID, roomCode)
	if err != nil {
		return nil, err
	}
	if game.Status != "started" {
		return nil, nonRetryableError("game %s is in status %q", game.ID, game.Status)
	}
	return game, nil
}

func logSkippedScore(kind string, gameID uuid.UUID, principal data.Principal) {
	slog.Warn(
		"skipped score of a non-participant",
		"kind", kind,
		"game_id", gameID,
		"principal_type", principal.Type,
		"principal_id", principal.ID(),
	)
}

func nonRetryableError(format string, args ...any) error {
	return fmt.Errorf(
		"%w: %s",
		realtime.ErrSaveNotRetryable,
		fmt.Sprintf(format, args...),
	)
}

func classifyPersistenceError(operation string, err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) &&
		(strings.HasPrefix(pgErr.Code, "22") ||
			strings.HasPrefix(pgErr.Code, "23") ||
			strings.HasPrefix(pgErr.Code, "42")) {
		return nonRetryableError("%s: %v", operation, err)
	}
	return fmt.Errorf("%s: %w", operation, err)
}
