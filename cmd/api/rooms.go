package main

import (
	"errors"
	"net/http"

	"mithrilTiles.abdulmoiz.net/internal/realtime"
)

// roomErrorResponse answers with the status that belongs to a refused room
// operation.
func (app *application) roomErrorResponse(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, realtime.ErrTooManyRooms):
		app.errorResponse(w, r, http.StatusTooManyRequests, err.Error())
	case errors.Is(err, realtime.ErrServerFull):
		app.errorResponse(w, r, http.StatusServiceUnavailable, err.Error())
	default:
		app.serverErrorResponse(w, r, err)
	}
}
