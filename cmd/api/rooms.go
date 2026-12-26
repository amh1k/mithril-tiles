package main

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"time"

	"github.com/julienschmidt/httprouter"
	"mithrilTiles.abdulmoiz.net/internal/realtime"
)

// roomCommandTimeout bounds how long a request waits for a room to react.
const roomCommandTimeout = 3 * time.Second

var roomCodePattern = regexp.MustCompile(`^[A-Z0-9]{4,12}$`)

// readRoomCode returns the room code of a request. If it returns false, the
// response has been sent.
func (app *application) readRoomCode(w http.ResponseWriter, r *http.Request) (string, bool) {
	roomCode := httprouter.ParamsFromContext(r.Context()).ByName("roomID")
	if !roomCodePattern.MatchString(roomCode) {
		app.failedValidationResponse(w, r, map[string]string{
			"room_code": "must be 4 to 12 capital letters or digits",
		})
		return "", false
	}
	return roomCode, true
}

// roomErrorResponse answers with the status that belongs to a refused room
// operation.
func (app *application) roomErrorResponse(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, context.Canceled) && r.Context().Err() != nil {
		return // the client is gone
	}
	if errors.Is(err, context.DeadlineExceeded) {
		app.errorResponse(w, r, http.StatusGatewayTimeout,
			"the room took too long to respond; check its state before trying again")
		return
	}
	for status, refusals := range map[int][]error{
		http.StatusBadRequest: {
			realtime.ErrNotEnoughPlayers,
			realtime.ErrInvalidSettings,
		},
		http.StatusForbidden: {
			realtime.ErrOnlyHostCanStart,
			realtime.ErrOnlyHostCanManageBots,
		},
		http.StatusNotFound: {
			realtime.ErrRoomNotFound,
			realtime.ErrBotUnavailable,
			realtime.ErrBotNotInRoom,
		},
		http.StatusConflict: {
			realtime.ErrGameStartInProgress,
			realtime.ErrGameAlreadyStarted,
			realtime.ErrRoomClosed,
			realtime.ErrRoomCodeUsed,
			realtime.ErrRoomFull,
			realtime.ErrBotsLocked,
			realtime.ErrBotAlreadyInRoom,
			realtime.ErrNameInUse,
		},
		http.StatusUnprocessableEntity: {realtime.ErrWordPackUnavailable},
		http.StatusTooManyRequests:     {realtime.ErrTooManyRooms},
		http.StatusServiceUnavailable:  {realtime.ErrServerFull, realtime.ErrShuttingDown},
	} {
		for _, refusal := range refusals {
			if errors.Is(err, refusal) {
				app.errorResponse(w, r, status, refusal.Error())
				return
			}
		}
	}
	app.serverErrorResponse(w, r, err)
}
