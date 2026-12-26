package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

var (
	ErrSaveNotRetryable     = errors.New("save cannot succeed if repeated")
	ErrSaveRetriesExhausted = errors.New("save retries exhausted")
	ErrRoomCodeUsed         = errors.New("this room code has already been used; choose a new room")
)

// GamePersistenceRequest is safe to repeat with the same GameID, also with other
// players: a game saved earlier, whose reply was lost, is replaced.
type GamePersistenceRequest struct {
	GameID           uuid.UUID
	RoomCode         string
	WordPackID       uuid.UUID
	SettingsSnapshot json.RawMessage
	Host             data.Principal
	Participants     []data.Principal
	Drawer           data.Principal
	DurationSeconds  int
}

type GamePersistenceResult struct {
	Game         *data.Game
	Participants []*data.GameParticipant
	Round        *data.GameRound
	Word         string
	// BotVocabulary holds words of the pack, from which bots guess without AI.
	// It must never be sent to players.
	BotVocabulary []string
}

// RoundStartRequest is safe to repeat: a round that was already started is
// returned as saved.
type RoundStartRequest struct {
	GameID          uuid.UUID
	RoomCode        string
	RoundNumber     int
	Drawer          data.Principal
	Participants    []data.Principal
	DurationSeconds int
}

type RoundStartResult struct {
	Word      string
	StartedAt time.Time
}

type PlayerRoundScore struct {
	Principal data.Principal
	Points    int
	IsDrawer  bool // the points are the bonus for the guesses of the others
}

// RoundEndRequest is safe to repeat: ending a completed round succeeds without
// saving its scores again.
type RoundEndRequest struct {
	GameID      uuid.UUID
	RoomCode    string
	RoundNumber int
	EndedAt     time.Time
	Scores      []PlayerRoundScore
}

type PlayerFinalScore struct {
	Principal data.Principal
	Points    int
}

type principalScoreKey struct {
	Type data.PrincipalType
	ID   uuid.UUID
}

func newPrincipalScoreKey(principal data.Principal) principalScoreKey {
	return principalScoreKey{
		Type: principal.Type,
		ID:   principal.ID(),
	}
}

type GameEndRequest struct {
	GameID   uuid.UUID
	RoomCode string
	Scores   []PlayerFinalScore
}

type GameEndResult struct {
	GameID      uuid.UUID
	FinalScores []*data.GameFinalScore
}

type GameAbandonRequest struct {
	GameID   uuid.UUID
	RoomCode string
}

type GameLifecycle interface {
	StartGame(context.Context, GamePersistenceRequest) (*GamePersistenceResult, error)
	StartRound(context.Context, RoundStartRequest) (*RoundStartResult, error)
	EndRound(context.Context, RoundEndRequest) error
	EndGame(context.Context, GameEndRequest) (*GameEndResult, error)
	// AbandonGame closes a game that cannot be completed. It does nothing if the
	// game has already ended or was never saved.
	AbandonGame(context.Context, GameAbandonRequest) error
}
