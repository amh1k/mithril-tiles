package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
	"mithrilTiles.abdulmoiz.net/internal/realtime"
)

func (app *application) createWebSocketTicketHandler(w http.ResponseWriter, r *http.Request) {
	roomID, ok := app.readRoomCode(w, r)
	if !ok {
		return
	}
	if !app.ensureRoomCodePlayable(w, r, roomID) {
		return
	}
	// A browser cannot see why a WebSocket was refused, so tell it here.
	if err := app.roomManager.CanJoin(roomID, *app.contextGetPrincipal(r)); err != nil {
		app.roomErrorResponse(w, r, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	ticket, err := app.models.WebSocketTickets.Issue(
		ctx,
		app.contextGetPrincipal(r),
		roomID,
		data.DefaultWebSocketTicketTTL,
	)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if err := app.writeJSON(w, http.StatusCreated, envelope{
		"websocket_ticket": ticket,
	}, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *application) handleWebSocket(w http.ResponseWriter, r *http.Request) {
	roomID, ok := app.readRoomCode(w, r)
	if !ok {
		return
	}
	if !app.ensureRoomCodePlayable(w, r, roomID) {
		return
	}

	principal := app.contextGetPrincipal(r)
	if !principal.IsAuthenticated() {
		ticket := r.URL.Query().Get("ticket")
		if ticket == "" {
			app.authenticationRequiredResponse(w, r)
			return
		}

		ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		defer cancel()
		ticketPrincipal, err := app.models.WebSocketTickets.Consume(ctx, ticket, roomID)
		if errors.Is(err, data.ErrRecordNotFound) {
			app.invalidWebSocketTicketResponse(w, r)
			return
		}
		if err != nil {
			app.serverErrorResponse(w, r, err)
			return
		}
		principal = ticketPrincipal
		r = app.contextSetPrincipal(r, principal)
	}

	room, err := app.roomManager.GetOrCreateRoom(roomID, *principal)
	if err != nil {
		app.roomErrorResponse(w, r, err)
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		OriginPatterns: app.config.cors.trustedOrigins,
	})
	if err != nil {
		app.logger.Error("websocket accept failed", "error", err)
		return
	}
	defer conn.Close(websocket.StatusNormalClosure, "connection closed")

	app.roomManager.ServePlayer(r.Context(), conn, room, principal)
}

const (
	// startRequestTimeout leaves time to answer before the server's write timeout.
	startRequestTimeout = 8 * time.Second
	maxSettingsBytes    = 4 << 10
)

func (app *application) handleStartGame(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), startRequestTimeout)
	defer cancel()
	r = r.WithContext(ctx)

	roomCode, ok := app.readRoomCode(w, r)
	if !ok {
		return
	}
	room, err := app.roomManager.FindRoom(roomCode)
	if err != nil {
		app.roomErrorResponse(w, r, err)
		return
	}
	var input struct {
		WordPackID       uuid.UUID       `json:"word_pack_id"`
		SettingsSnapshot json.RawMessage `json:"settings_snapshot"`
	}
	if err := app.readJSON(w, r, &input); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	if input.WordPackID == uuid.Nil {
		app.badRequestResponse(w, r, errors.New("word_pack_id must be provided"))
		return
	}
	if len(input.SettingsSnapshot) == 0 {
		input.SettingsSnapshot = json.RawMessage(`{}`)
	}
	if len(input.SettingsSnapshot) > maxSettingsBytes {
		app.badRequestResponse(w, r, fmt.Errorf("settings_snapshot must not be larger than %d bytes", maxSettingsBytes))
		return
	}
	var settings map[string]json.RawMessage
	if err := json.Unmarshal(input.SettingsSnapshot, &settings); err != nil || settings == nil {
		app.badRequestResponse(w, r, errors.New("settings_snapshot must be a JSON object"))
		return
	}
	if !app.ensureRoomCodeUnused(w, r, roomCode) {
		return
	}

	result, err := room.StartGame(ctx, realtime.GameStartRequest{
		RequestedBy:      app.contextGetPrincipal(r).ID(),
		WordPackID:       input.WordPackID,
		SettingsSnapshot: input.SettingsSnapshot,
	})
	if err != nil {
		app.roomErrorResponse(w, r, err)
		return
	}
	err = app.writeJSON(w, http.StatusCreated, envelope{
		"game":              result.Game,
		"game_participants": result.Participants,
		"round":             newStartedRound(result.Round),
	}, nil)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// startedRound is a round without its word. The host may have to guess it.
type startedRound struct {
	ID                  uuid.UUID  `json:"id"`
	GameID              uuid.UUID  `json:"game_id"`
	RoundNumber         int        `json:"round_number"`
	DrawerParticipantID uuid.UUID  `json:"drawer_participant_id"`
	Status              string     `json:"status"`
	DurationSeconds     int        `json:"duration_seconds"`
	StartedAt           time.Time  `json:"started_at"`
	EndedAt             *time.Time `json:"ended_at"`
}

func newStartedRound(round *data.GameRound) startedRound {
	return startedRound{
		ID:                  round.ID,
		GameID:              round.GameID,
		RoundNumber:         round.RoundNumber,
		DrawerParticipantID: round.DrawerParticipantID,
		Status:              round.Status,
		DurationSeconds:     round.DurationSeconds,
		StartedAt:           round.StartedAt,
		EndedAt:             round.EndedAt,
	}
}

func (app *application) ensureRoomCodePlayable(
	w http.ResponseWriter,
	r *http.Request,
	roomCode string,
) bool {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()

	hasClosedGame, err := app.models.Games.HasClosedForRoom(ctx, roomCode)
	if err != nil {
		app.roomErrorResponse(w, r, fmt.Errorf("check room code state: %w", err))
		return false
	}
	if hasClosedGame {
		app.errorResponse(
			w,
			r,
			http.StatusConflict,
			"this room code has already been used; choose a new room",
		)
		return false
	}

	return true
}

func (app *application) ensureRoomCodeUnused(
	w http.ResponseWriter,
	r *http.Request,
	roomCode string,
) bool {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()

	hasGame, err := app.models.Games.HasAnyForRoom(ctx, roomCode)
	if err != nil {
		app.roomErrorResponse(w, r, fmt.Errorf("check room code availability: %w", err))
		return false
	}
	if hasGame {
		app.errorResponse(
			w,
			r,
			http.StatusConflict,
			"this room code has already been used; choose a new room",
		)
		return false
	}

	return true
}
