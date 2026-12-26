package data

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type GameModel struct {
	DB *pgxpool.Pool
}

type Game struct {
	ID                uuid.UUID       `json:"id"`
	RoomCode          string          `json:"room_code"`
	HostParticipantID uuid.UUID       `json:"host_participant_id"`
	WordPackID        uuid.UUID       `json:"word_pack_id"`
	Status            string          `json:"status"`
	SettingsSnapshot  json.RawMessage `json:"settings_snapshot"`
	StartedAt         time.Time       `json:"started_at"`
	EndedAt           *time.Time      `json:"ended_at"`
	CreatedAt         time.Time       `json:"created_at"`
}

// HasClosedForRoom reports whether a room's game reached a terminal state. Such a
// room code stays used, because finished games cannot be reopened.
func (m *GameModel) HasClosedForRoom(ctx context.Context, roomCode string) (bool, error) {
	const query = `
		SELECT EXISTS (
			SELECT 1
			FROM games
			WHERE room_code = $1
				AND status IN ('completed', 'abandoned', 'cancelled')
		)`

	var exists bool
	if err := m.DB.QueryRow(ctx, query, roomCode).Scan(&exists); err != nil {
		return false, err
	}

	return exists, nil
}

func (m *GameModel) GetByIDForUpdate(
	ctx context.Context,
	tx pgx.Tx,
	gameID uuid.UUID,
) (*Game, error) {
	query := `
	SELECT
		id,
		room_code,
		host_participant_id,
		word_pack_id,
		status,
		settings_snapshot,
		started_at,
		ended_at,
		created_at
	FROM games
	WHERE id = $1
	FOR UPDATE`

	game := &Game{}
	err := tx.QueryRow(ctx, query, gameID).Scan(
		&game.ID,
		&game.RoomCode,
		&game.HostParticipantID,
		&game.WordPackID,
		&game.Status,
		&game.SettingsSnapshot,
		&game.StartedAt,
		&game.EndedAt,
		&game.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrRecordNotFound
	}
	if err != nil {
		return nil, err
	}

	return game, nil
}

func (m *GameModel) CompleteWithTx(
	ctx context.Context,
	tx pgx.Tx,
	gameID uuid.UUID,
	endedAt time.Time,
) (*Game, error) {
	query := `
	UPDATE games
	SET status = 'completed',
		ended_at = $1
	WHERE id = $2
		AND status = 'started'
	RETURNING
		id,
		room_code,
		host_participant_id,
		word_pack_id,
		status,
		settings_snapshot,
		started_at,
		ended_at,
		created_at`

	game := &Game{}
	err := tx.QueryRow(ctx, query, endedAt, gameID).Scan(
		&game.ID,
		&game.RoomCode,
		&game.HostParticipantID,
		&game.WordPackID,
		&game.Status,
		&game.SettingsSnapshot,
		&game.StartedAt,
		&game.EndedAt,
		&game.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrRecordNotFound
	}
	if err != nil {
		return nil, err
	}

	return game, nil
}

// AbandonWithTx closes a started game that cannot be completed.
func (m *GameModel) AbandonWithTx(
	ctx context.Context,
	tx pgx.Tx,
	gameID uuid.UUID,
	endedAt time.Time,
) error {
	const query = `
	UPDATE games
	SET status = 'abandoned',
		ended_at = GREATEST($1, started_at)
	WHERE id = $2
		AND status = 'started'`

	_, err := tx.Exec(ctx, query, endedAt, gameID)
	return err
}

// AbandonStaleGames closes games, with their active rounds, that started longer
// ago than any game can last. Their server stopped without closing them. It
// returns the number of closed games and is safe to run at any time.
func (m *GameModel) AbandonStaleGames(ctx context.Context, olderThan time.Duration) (int, error) {
	const query = `
	WITH stale AS (
		UPDATE games
		SET status = 'abandoned',
			ended_at = GREATEST(now(), started_at)
		WHERE status = 'started'
			AND started_at < $1
		RETURNING id
	), stale_rounds AS (
		UPDATE game_rounds
		SET status = 'abandoned',
			ended_at = GREATEST(now(), game_rounds.started_at)
		FROM stale
		WHERE game_rounds.game_id = stale.id
			AND game_rounds.status = 'started'
	)
	SELECT count(*) FROM stale`

	var abandoned int
	err := m.DB.QueryRow(ctx, query, time.Now().Add(-olderThan)).Scan(&abandoned)
	return abandoned, err
}

// DeleteStartedWithTx removes a started game with its participants and rounds. It
// does nothing if there is no such game, or if it has ended.
func (m *GameModel) DeleteStartedWithTx(
	ctx context.Context,
	tx pgx.Tx,
	gameID uuid.UUID,
	roomCode string,
) error {
	_, err := tx.Exec(ctx, `DELETE FROM games WHERE id = $1 AND room_code = $2 AND status = 'started'`, gameID, roomCode)
	return err
}

func (m *GameModel) InsertWithTx(
	ctx context.Context,
	tx pgx.Tx,
	game *Game,
) (*Game, error) {
	query := `
	INSERT INTO games (
		id,
		room_code,
		host_participant_id,
		word_pack_id,
		status,
		settings_snapshot,
		started_at,
		ended_at
	)
	VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
	RETURNING
		id,
		room_code,
		host_participant_id,
		word_pack_id,
		status,
		settings_snapshot,
		started_at,
		ended_at,
		created_at`

	err := tx.QueryRow(
		ctx,
		query,
		game.ID,
		game.RoomCode,
		game.HostParticipantID,
		game.WordPackID,
		game.Status,
		game.SettingsSnapshot,
		game.StartedAt,
		game.EndedAt,
	).Scan(
		&game.ID,
		&game.RoomCode,
		&game.HostParticipantID,
		&game.WordPackID,
		&game.Status,
		&game.SettingsSnapshot,
		&game.StartedAt,
		&game.EndedAt,
		&game.CreatedAt,
	)
	if err != nil {
		return nil, err
	}

	return game, nil
}
