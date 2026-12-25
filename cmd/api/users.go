package main

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/julienschmidt/httprouter"
	"mithrilTiles.abdulmoiz.net/internal/data"
	"mithrilTiles.abdulmoiz.net/internal/validator"
)

// sessionTTL is how long users and guests stay signed in.
const sessionTTL = 3 * 24 * time.Hour

func (app *application) registerUserHandler(w http.ResponseWriter, r *http.Request) {
	var input struct {
		DisplayName string `json:"display_name"`
		Handle      string `json:"handle"`
		Email       string `json:"email"`
		Password    string `json:"password"`
		AvatarURL   string `json:"avatar_url"`
	}
	err := app.readJSON(w, r, &input)
	if err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	input.DisplayName = strings.TrimSpace(input.DisplayName)
	input.Handle = strings.TrimSpace(input.Handle)
	input.Email = data.NormalizeEmail(input.Email)
	input.AvatarURL = strings.TrimSpace(input.AvatarURL)

	v := validator.New()
	data.ValidateDisplayName(v, input.DisplayName)
	data.Validatehandle(v, input.Handle)
	data.ValidateEmail(v, input.Email)
	data.ValidatePasswordPlaintext(v, input.Password)
	data.ValidateAvatarURL(v, input.AvatarURL)
	if !v.Valid() {
		app.failedValidationResponse(w, r, v.Errors)
		return
	}

	user := &data.User{
		DisplayName: input.DisplayName,
		Handle:      input.Handle,
		Email:       input.Email,
		AvatarURL:   input.AvatarURL,
	}
	err = user.Password.Set(input.Password)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	token, err := app.models.Users.InsertWithToken(user, sessionTTL)
	if err != nil {
		switch {
		case errors.Is(err, data.ErrDuplicateEmail):
			v.AddError("email", "a user with this email address already exists")
			app.failedValidationResponse(w, r, v.Errors)
		case errors.Is(err, data.ErrDuplicateHandle):
			v.AddError("handle", "a user with this handle already exists")
			app.failedValidationResponse(w, r, v.Errors)
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	err = app.writeJSON(w, http.StatusCreated, envelope{
		"user":                 user,
		"authentication_token": token,
	}, nil)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *application) loginUserHandler(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	err := app.readJSON(w, r, &input)
	if err != nil {
		app.badRequestResponse(w, r, err)
		return

	}
	email := strings.TrimSpace(input.Email)
	attemptKey, allowed := app.allowLoginAttempt(w, r, data.NormalizeEmail(email))
	if !allowed {
		return
	}

	var user *data.User
	// PostgreSQL refuses NUL characters, and no account has control characters.
	if validator.SingleLine(email) {
		user, err = app.models.Users.GetByEmail(email)
		if err != nil && !errors.Is(err, data.ErrRecordNotFound) {
			app.serverErrorResponse(w, r, err)
			return
		}
	}
	if user == nil {
		data.MatchesUnknownAccount(input.Password)
		app.invalidCredentialsResponse(w, r)
		return
	}
	match, err := user.Password.Matches(input.Password)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !match {
		app.invalidCredentialsResponse(w, r)
		return
	}
	app.passwordLimiter.reset(attemptKey)
	// Only someone who knows the password may learn the status.
	if user.AccountStatus != data.AccountStatusActive {
		app.errorResponse(w, r, http.StatusForbidden, "this account is not active")
		return
	}
	token, err := app.models.Tokens.NewForLogin(user, sessionTTL)
	if err != nil {
		switch {
		case errors.Is(err, data.ErrRecordNotFound):
			app.invalidCredentialsResponse(w, r)
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}
	err = app.writeJSON(w, http.StatusCreated, envelope{
		"user":                 user,
		"authentication_token": token,
	}, nil)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *application) deleteUserHandler(w http.ResponseWriter, r *http.Request) {
	var input struct {
		CurrentPassword string `json:"current_password"`
	}
	err := app.readJSON(w, r, &input)
	// Without a body, the check below says what is missing.
	if err != nil && !errors.Is(err, errEmptyBody) {
		app.badRequestResponse(w, r, err)
		return
	}
	user, err := app.models.Users.Get(app.contextGetPrincipal(r).ID())
	if err != nil {
		switch {
		case errors.Is(err, data.ErrRecordNotFound):
			app.notFoundResponse(w, r)
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}
	if !app.checkCurrentPassword(w, r, user, input.CurrentPassword) {
		return
	}

	err = app.models.Users.Delete(user.ID, &user.Password)
	if err != nil {
		switch {
		case errors.Is(err, data.ErrEditConflict):
			app.accountChangedResponse(w, r)
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}
	err = app.writeJSON(w, http.StatusOK, envelope{"message": "user successfully deleted"}, nil)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *application) updateUserHandler(w http.ResponseWriter, r *http.Request) {
	id := app.contextGetPrincipal(r).ID()
	user, err := app.models.Users.Get(id)
	if err != nil {
		switch {
		case errors.Is(err, data.ErrRecordNotFound):
			app.notFoundResponse(w, r)
		default:

			app.serverErrorResponse(w, r, err)
		}
		return
	}
	var input struct {
		DisplayName     *string `json:"display_name"`
		Handle          *string `json:"handle"`
		Email           *string `json:"email"`
		Password        *string `json:"password"`
		AvatarURL       *string `json:"avatar_url"`
		CurrentPassword string  `json:"current_password"`
	}
	err = app.readJSON(w, r, &input)
	if err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	// Validate only what changes: older accounts may hold values that the
	// current rules refuse.
	v := validator.New()
	var changes data.UserChanges
	if input.DisplayName != nil && *input.DisplayName != user.DisplayName {
		displayName := strings.TrimSpace(*input.DisplayName)
		data.ValidateDisplayName(v, displayName)
		changes.DisplayName = &displayName
	}
	if input.Handle != nil && *input.Handle != user.Handle {
		handle := strings.TrimSpace(*input.Handle)
		data.Validatehandle(v, handle)
		changes.Handle = &handle
	}
	if input.Email != nil && *input.Email != user.Email {
		email := data.NormalizeEmail(*input.Email)
		data.ValidateEmail(v, email)
		changes.Email = &email
	}
	if input.AvatarURL != nil && *input.AvatarURL != user.AvatarURL {
		avatarURL := strings.TrimSpace(*input.AvatarURL)
		data.ValidateAvatarURL(v, avatarURL)
		changes.AvatarURL = &avatarURL
	}
	if input.Password != nil {
		data.ValidatePasswordPlaintext(v, *input.Password)
	}
	if !v.Valid() {
		app.failedValidationResponse(w, r, v.Errors)
		return
	}

	var checkedPassword *data.Password
	if changes.Email != nil || input.Password != nil {
		if !app.checkCurrentPassword(w, r, user, input.CurrentPassword) {
			return
		}
		checkedPassword = &user.Password
	}
	if input.Password != nil {
		changes.Password = &data.Password{}
		err = changes.Password.Set(*input.Password)
		if err != nil {
			app.serverErrorResponse(w, r, err)
			return
		}
	}

	updated, token, err := app.models.Users.Update(user.ID, changes, checkedPassword, sessionTTL)
	if err != nil {
		switch {
		case errors.Is(err, data.ErrDuplicateEmail):
			v.AddError("email", "a user with this email address already exists")
			app.failedValidationResponse(w, r, v.Errors)
		case errors.Is(err, data.ErrDuplicateHandle):
			v.AddError("handle", "a user with this handle already exists")
			app.failedValidationResponse(w, r, v.Errors)
		case errors.Is(err, data.ErrEditConflict):
			app.accountChangedResponse(w, r)
		case errors.Is(err, data.ErrRecordNotFound):
			app.notFoundResponse(w, r)
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	response := envelope{"user": updated}
	if token != nil {
		// The old token was revoked together with all others.
		response["authentication_token"] = token
	}
	err = app.writeJSON(w, http.StatusOK, response, nil)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// checkCurrentPassword protects changes that a stolen token alone must not be
// able to make. It writes the response when the check fails.
func (app *application) checkCurrentPassword(
	w http.ResponseWriter,
	r *http.Request,
	user *data.User,
	currentPassword string,
) bool {
	v := validator.New()
	v.Check(currentPassword != "", "current_password", "must be provided")
	if !v.Valid() {
		app.failedValidationResponse(w, r, v.Errors)
		return false
	}
	// Only someone who is signed in gets here, so an outsider cannot use this
	// limit against the owner.
	attemptKey := passwordAttemptKey("confirm", user.ID.String())
	if !app.allowPasswordAttempt(w, r, app.passwordLimiter, attemptKey) {
		return false
	}
	match, err := user.Password.Matches(currentPassword)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return false
	}
	if !match {
		v.AddError("current_password", "is incorrect")
		app.failedValidationResponse(w, r, v.Errors)
		return false
	}
	app.passwordLimiter.reset(attemptKey)
	return true
}

func (app *application) uploadAvatarHandler(w http.ResponseWriter, r *http.Request) {
	if app.avatarUploader == nil {
		app.errorResponse(w, r, http.StatusServiceUnavailable, "avatar uploads are not available")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxAvatarRequestSize)
	err := r.ParseMultipartForm(maxAvatarRequestSize)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			app.errorResponse(w, r, http.StatusRequestEntityTooLarge, "the upload must not be larger than 5 MB")
			return
		}
		app.badRequestResponse(w, r, err)
		return
	}
	defer r.MultipartForm.RemoveAll()

	file, _, err := r.FormFile("avatar")
	if err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	defer file.Close()
	isImage, err := isAvatarImage(file)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !isImage {
		app.failedValidationResponse(w, r, map[string]string{
			"avatar": "must be a PNG, JPEG, or WebP image",
		})
		return
	}

	userID := app.contextGetPrincipal(r).ID()
	ctx, cancel := context.WithTimeout(r.Context(), avatarUploadTimeout)
	defer cancel()
	avatarURL, err := app.avatarUploader.Upload(ctx, file, newAvatarID(userID))
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	err = app.models.Users.UpdateAvatar(r.Context(), userID, avatarURL)
	if err != nil {
		switch {
		case errors.Is(err, data.ErrRecordNotFound):
			app.notFoundResponse(w, r)
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}
	err = app.writeJSON(w, http.StatusOK, envelope{
		"avatar_url": avatarURL,
	}, nil)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *application) getPrincipalByGameAndParticipant(
	w http.ResponseWriter,
	r *http.Request,
) {
	params := httprouter.ParamsFromContext(r.Context())
	gameID, err := uuid.Parse(params.ByName("gameID"))
	if err != nil {
		app.badRequestResponse(w, r, errors.New("invalid game ID"))
		return
	}
	participantID, err := uuid.Parse(params.ByName("participantID"))
	if err != nil {
		app.badRequestResponse(w, r, errors.New("invalid participant ID"))
		return
	}

	principal, err := app.models.GameParticipants.GetPrincipal(
		r.Context(),
		gameID,
		participantID,
	)
	if err != nil {
		switch {
		case errors.Is(err, data.ErrRecordNotFound):
			app.notFoundResponse(w, r)
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	err = app.writeJSON(
		w,
		http.StatusOK,
		envelope{"principal": principal},
		nil,
	)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
