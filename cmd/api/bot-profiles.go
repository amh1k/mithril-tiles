package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
	"mithrilTiles.abdulmoiz.net/internal/realtime"
	"mithrilTiles.abdulmoiz.net/internal/validator"
)

// ```text
// GET    /v1/bot-profiles
// POST   /v1/rooms/:roomCode/bots
// DELETE /v1/rooms/:roomCode/bots/:botProfileID
// ```
func (app *application) listActiveBotProfiles(w http.ResponseWriter, r *http.Request) {
	botProfiles, err := app.models.BotProfile.ListActive()
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	app.writeJSON(w, http.StatusOK, envelope{
		"bot_profiles": botProfiles,
	}, nil)
}

func (app *application) listBotProfilesHandler(w http.ResponseWriter, r *http.Request) {
	botProfiles, err := app.models.BotProfile.List()
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	app.writeJSON(w, http.StatusOK, envelope{"bot_profiles": botProfiles}, nil)
}

func (app *application) createBotProfileHandler(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Name          string  `json:"name"`
		Difficulty    string  `json:"difficulty"`
		BehaviorStyle string  `json:"behavior_style"`
		AvatarURL     *string `json:"avatar_url"`
		IsActive      *bool   `json:"is_active"`
	}
	if err := app.readJSON(w, r, &input); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	botProfile := &data.BotProfile{
		Name:          strings.TrimSpace(input.Name),
		Difficulty:    strings.ToLower(strings.TrimSpace(input.Difficulty)),
		BehaviorStyle: strings.TrimSpace(input.BehaviorStyle),
		AvatarURL:     input.AvatarURL,
		IsActive:      true,
	}
	if input.IsActive != nil {
		botProfile.IsActive = *input.IsActive
	}
	if !validateBotProfileInput(app, w, r, botProfile) {
		return
	}
	if err := app.models.BotProfile.Insert(botProfile); err != nil {
		if errors.Is(err, data.ErrDuplicateBotProfileName) {
			app.failedValidationResponse(w, r, map[string]string{"name": "a bot profile with this name already exists"})
			return
		}
		app.serverErrorResponse(w, r, err)
		return
	}
	app.writeJSON(w, http.StatusCreated, envelope{"bot_profile": botProfile}, nil)
}

func (app *application) updateBotProfileHandler(w http.ResponseWriter, r *http.Request) {
	id, err := app.readIDParam(r)
	if err != nil {
		app.notFoundResponse(w, r)
		return
	}
	botProfile, err := app.models.BotProfile.Get(id)
	if err != nil {
		if errors.Is(err, data.ErrRecordNotFound) {
			app.notFoundResponse(w, r)
			return
		}
		app.serverErrorResponse(w, r, err)
		return
	}

	var input struct {
		Name          *string         `json:"name"`
		Difficulty    *string         `json:"difficulty"`
		BehaviorStyle *string         `json:"behavior_style"`
		AvatarURL     json.RawMessage `json:"avatar_url"`
		IsActive      *bool           `json:"is_active"`
	}
	if err := app.readJSON(w, r, &input); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	if input.Name != nil {
		botProfile.Name = strings.TrimSpace(*input.Name)
	}
	if input.Difficulty != nil {
		botProfile.Difficulty = strings.ToLower(strings.TrimSpace(*input.Difficulty))
	}
	if input.BehaviorStyle != nil {
		botProfile.BehaviorStyle = strings.TrimSpace(*input.BehaviorStyle)
	}
	if len(input.AvatarURL) > 0 {
		if strings.TrimSpace(string(input.AvatarURL)) == "null" {
			botProfile.AvatarURL = nil
		} else {
			var avatarURL string
			if err := json.Unmarshal(input.AvatarURL, &avatarURL); err != nil {
				app.badRequestResponse(w, r, err)
				return
			}
			botProfile.AvatarURL = &avatarURL
		}
	}
	if input.IsActive != nil {
		botProfile.IsActive = *input.IsActive
	}
	if !validateBotProfileInput(app, w, r, botProfile) {
		return
	}
	if err := app.models.BotProfile.Update(botProfile); err != nil {
		if errors.Is(err, data.ErrDuplicateBotProfileName) {
			app.failedValidationResponse(w, r, map[string]string{"name": "a bot profile with this name already exists"})
			return
		}
		app.serverErrorResponse(w, r, err)
		return
	}
	app.writeJSON(w, http.StatusOK, envelope{"bot_profile": botProfile}, nil)
}

func (app *application) deleteBotProfileHandler(w http.ResponseWriter, r *http.Request) {
	id, err := app.readIDParam(r)
	if err != nil {
		app.notFoundResponse(w, r)
		return
	}
	if err := app.models.BotProfile.Delete(id); err != nil {
		if errors.Is(err, data.ErrRecordNotFound) {
			app.notFoundResponse(w, r)
			return
		}
		if errors.Is(err, data.ErrBotProfileInUse) {
			app.errorResponse(w, r, http.StatusConflict, "bot profile cannot be deleted because it is referenced by game history")
			return
		}
		app.serverErrorResponse(w, r, err)
		return
	}
	app.writeJSON(w, http.StatusOK, envelope{"message": "bot profile successfully deleted"}, nil)
}

func validateBotProfileInput(app *application, w http.ResponseWriter, r *http.Request, botProfile *data.BotProfile) bool {
	v := validator.New()
	data.ValidateBotProfile(v, botProfile)
	if v.Valid() {
		return true
	}
	app.failedValidationResponse(w, r, v.Errors)
	return false
}

func (app *application) insertBotToRoom(w http.ResponseWriter, r *http.Request) {
	room, botID, ok := app.readRoomBot(w, r)
	if !ok {
		return
	}
	botProfile, err := app.models.BotProfile.GetActive(botID)
	if errors.Is(err, data.ErrRecordNotFound) {
		err = realtime.ErrBotUnavailable
	}
	if err != nil {
		app.roomErrorResponse(w, r, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), roomCommandTimeout)
	defer cancel()
	if err := room.AddBot(ctx, app.contextGetPrincipal(r).ID(), *botProfile); err != nil {
		app.roomErrorResponse(w, r, err)
		return
	}
	app.writeJSON(w, http.StatusOK, envelope{"bot_profile": botProfile}, nil)
}

func (app *application) deleteBotFromRoom(w http.ResponseWriter, r *http.Request) {
	room, botID, ok := app.readRoomBot(w, r)
	if !ok {
		return
	}
	botProfile, err := app.models.BotProfile.Get(botID)
	if errors.Is(err, data.ErrRecordNotFound) {
		err = realtime.ErrBotUnavailable
	}
	if err != nil {
		app.roomErrorResponse(w, r, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), roomCommandTimeout)
	defer cancel()
	if err := room.RemoveBot(ctx, app.contextGetPrincipal(r).ID(), botID); err != nil {
		app.roomErrorResponse(w, r, err)
		return
	}
	app.writeJSON(w, http.StatusOK, envelope{"bot_profile": botProfile}, nil)
}

// readRoomBot reads which bot of which open room a request is about. If it
// returns false, the response has been sent.
func (app *application) readRoomBot(w http.ResponseWriter, r *http.Request) (*realtime.Room, uuid.UUID, bool) {
	roomCode, ok := app.readRoomCode(w, r)
	if !ok {
		return nil, uuid.Nil, false
	}
	room, err := app.roomManager.FindRoom(roomCode)
	if err != nil {
		app.roomErrorResponse(w, r, err)
		return nil, uuid.Nil, false
	}
	var input struct {
		ID uuid.UUID `json:"id"`
	}
	if err := app.readJSON(w, r, &input); err != nil {
		app.errorResponse(w, r, http.StatusUnprocessableEntity, err.Error())
		return nil, uuid.Nil, false
	}
	if input.ID == uuid.Nil {
		app.failedValidationResponse(w, r, map[string]string{"id": "must be provided"})
		return nil, uuid.Nil, false
	}
	return room, input.ID, true
}
