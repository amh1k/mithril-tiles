package data

import (
	"context"
	"crypto/sha256"
	"errors"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
	"mithrilTiles.abdulmoiz.net/internal/validator"
)

type UserModel struct {
	DB *pgxpool.Pool
}

var (
	ErrDuplicateEmail  = errors.New("duplicate email")
	ErrDuplicateHandle = errors.New("duplicate handle")
	ErrAmbiguousEmail  = errors.New("several accounts match this email")
)

const (
	UserRoleNormal = "normal"
	UserRoleAdmin  = "admin"

	AccountStatusActive  = "active"
	AccountStatusDeleted = "deleted"

	// DeletedDisplayName replaces the name of a deleted account everywhere.
	DeletedDisplayName = "Deleted player"
)

type User struct {
	ID            uuid.UUID `json:"id"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
	DisplayName   string    `json:"display_name"`
	Role          string    `json:"role"`
	AccountStatus string    `json:"account_status"`
	Handle        string    `json:"handle"`
	Email         string    `json:"email"`
	Password      Password  `json:"-"`
	Activated     bool      `json:"activated"`
	AvatarURL     string    `json:"avatar_url"`
}
type Password struct {
	Plaintext *string
	Hash      []byte
}

const passwordHashCost = 12

// unknownAccountPassword is the hash of a discarded random value. Comparing
// with it takes as long as checking the password of a real account.
var unknownAccountPassword = Password{
	Hash: []byte("$2a$12$0mE7zdMv5tI.fnMEMnDygu6F4hN.NnaQTfvS/6/t2u.ArpLGAvVLC"),
}

// MatchesUnknownAccount does the work of a password check for an account that
// does not exist, so that response times do not reveal which accounts do.
func MatchesUnknownAccount(plaintextPassword string) {
	unknownAccountPassword.Matches(plaintextPassword)
}

func (p *Password) Set(plaintextpassword string) error {
	hash, err := bcrypt.GenerateFromPassword([]byte(plaintextpassword), passwordHashCost)
	if err != nil {
		return err
	}
	p.Plaintext = &plaintextpassword
	p.Hash = hash
	return nil
}
func (p *Password) Matches(plaintextPassword string) (bool, error) {
	err := bcrypt.CompareHashAndPassword(p.Hash, []byte(plaintextPassword))
	if err != nil {
		switch {
		case errors.Is(err, bcrypt.ErrMismatchedHashAndPassword):
			return false, nil
		default:
			return false, err
		}
	}
	return true, nil
}

const (
	maxEmailLength     = 254
	maxAvatarURLLength = 2048

	// reservedDisplayName is the sender name of the game's own chat messages.
	reservedDisplayName = "system"
)

var handleRX = regexp.MustCompile(`^[a-zA-Z0-9_.-]+$`)

// NormalizeEmail returns the form in which emails are stored.
func NormalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func ValidateEmail(v *validator.Validator, email string) {
	v.Check(email != "", "email", "must be provided")
	v.Check(len(email) <= maxEmailLength, "email", "must not be more than 254 bytes long")
	v.Check(validator.Matches(email, validator.EmailRX), "email", "must be a valid email address")
}
func ValidatePasswordPlaintext(v *validator.Validator, password string) {
	v.Check(password != "", "password", "must be provided")
	v.Check(len(password) >= 8, "password", "must be at least 8 bytes long")
	v.Check(len(password) <= 72, "password", "must not be more than 72 bytes long")
}
func ValidateDisplayName(v *validator.Validator, displayName string) {
	v.Check(strings.TrimSpace(displayName) != "", "display_name", "must be provided")
	v.Check(len(displayName) >= 3, "display_name", "must be at least 3 bytes long")
	v.Check(len(displayName) <= 60, "display_name", "must not be more than 60 bytes long")
	v.Check(validator.SingleLine(displayName), "display_name", "must not contain control characters")
	v.Check(!isReservedDisplayName(displayName), "display_name", "is reserved")
}

func isReservedDisplayName(displayName string) bool {
	// Ignore invisible characters, so that a lookalike is refused too.
	visible := strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, displayName)
	return strings.EqualFold(strings.TrimSpace(visible), reservedDisplayName)
}

// Validatehandle checks a new handle. Older accounts may hold handles with
// other characters, so do not apply it to a handle that is not being changed.
func Validatehandle(v *validator.Validator, handle string) {
	v.Check(strings.TrimSpace(handle) != "", "handle", "must be provided")
	v.Check(len(handle) >= 3, "handle", "must be atleast 3 bytes long")
	v.Check(len(handle) <= 60, "handle", "must not be more than 60 bytes long")
	v.Check(
		validator.Matches(handle, handleRX),
		"handle",
		"must contain only letters, digits, underscores, dots, and hyphens",
	)
}

func ValidateAvatarURL(v *validator.Validator, avatarURL string) {
	if avatarURL == "" {
		return
	}
	v.Check(len(avatarURL) <= maxAvatarURLLength, "avatar_url", "must not be more than 2048 bytes long")
	location, err := url.Parse(avatarURL)
	v.Check(
		err == nil &&
			location.Scheme == "https" &&
			location.Hostname() != "" &&
			location.User == nil &&
			validator.SingleLine(avatarURL),
		"avatar_url",
		"must be an https URL",
	)
}

// userColumns avoids NULLs: deleted accounts have no email, handle or avatar.
const userColumns = `
	users.id,
	users.created_at,
	users.updated_at,
	users.role,
	users.account_status,
	users.display_name,
	COALESCE(users.handle, ''),
	COALESCE(users.email, ''),
	COALESCE(users.avatar_url, ''),
	users.password`

func scanUser(row pgx.Row) (*User, error) {
	var user User
	err := row.Scan(
		&user.ID,
		&user.CreatedAt,
		&user.UpdatedAt,
		&user.Role,
		&user.AccountStatus,
		&user.DisplayName,
		&user.Handle,
		&user.Email,
		&user.AvatarURL,
		&user.Password.Hash,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrRecordNotFound
	}
	if err != nil {
		return nil, err
	}
	return &user, nil
}

func mapUserError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch pgErr.ConstraintName {
		case "users_email_key", "users_email_lower_key":
			return ErrDuplicateEmail
		case "users_handle_key", "users_handle_lower_key":
			return ErrDuplicateHandle
		}
	}
	return err
}

// claimIdentity checks that no other account uses the email or handle in any
// letter case. The unique indexes cannot be relied on for this, because they
// are missing on databases that already held duplicates (migration 9). The
// locks make concurrent claims of the same value wait for each other.
func claimIdentity(ctx context.Context, tx pgx.Tx, id uuid.UUID, email, handle *string) error {
	for _, claim := range []struct {
		column    string
		value     *string
		duplicate error
	}{
		{"email", email, ErrDuplicateEmail},
		{"handle", handle, ErrDuplicateHandle},
	} {
		if claim.value == nil {
			continue
		}
		_, err := tx.Exec(
			ctx,
			`SELECT pg_advisory_xact_lock(hashtextextended('users.' || $1::text || ':' || lower($2::text), 0))`,
			claim.column,
			*claim.value,
		)
		if err != nil {
			return err
		}
		var taken bool
		err = tx.QueryRow(
			ctx,
			`SELECT EXISTS (
				SELECT 1 FROM users WHERE lower(`+claim.column+`) = lower($1) AND id <> $2
			)`,
			*claim.value,
			id,
		).Scan(&taken)
		if err != nil {
			return err
		}
		if taken {
			return claim.duplicate
		}
	}
	return nil
}

func (m UserModel) Insert(user *User) error {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return pgx.BeginFunc(ctx, m.DB, func(tx pgx.Tx) error {
		return insertUser(ctx, tx, user)
	})
}

// InsertWithToken creates the account and signs it in, or does neither.
func (m UserModel) InsertWithToken(user *User, ttl time.Duration) (*Token, error) {
	token, err := generateToken(ttl, ScopeAuthentication)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	err = pgx.BeginFunc(ctx, m.DB, func(tx pgx.Tx) error {
		if err := insertUser(ctx, tx, user); err != nil {
			return err
		}
		token.UserID = &user.ID
		return insertToken(ctx, tx, token)
	})
	if err != nil {
		return nil, err
	}
	return token, nil
}

func insertUser(ctx context.Context, tx pgx.Tx, user *User) error {
	if err := claimIdentity(ctx, tx, uuid.Nil, &user.Email, &user.Handle); err != nil {
		return err
	}
	query := `
	INSERT INTO users (display_name, handle, email, password, avatar_url)
	VALUES ($1, $2, $3, $4, $5)
	RETURNING id, role, account_status, created_at, updated_at`
	args := []any{user.DisplayName, user.Handle, user.Email, user.Password.Hash, user.AvatarURL}
	err := tx.QueryRow(ctx, query, args...).Scan(
		&user.ID,
		&user.Role,
		&user.AccountStatus,
		&user.CreatedAt,
		&user.UpdatedAt,
	)
	return mapUserError(err)
}

// Delete removes everything that identifies the user. The row itself stays,
// because game history refers to it. The email and handle become free again. It
// returns ErrEditConflict if the password is no longer the one that was checked.
func (m UserModel) Delete(id uuid.UUID, checkedPassword *Password) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return pgx.BeginFunc(ctx, m.DB, func(tx pgx.Tx) error {
		// '!' is not a bcrypt hash, so no password matches it.
		result, err := tx.Exec(
			ctx,
			`UPDATE users
			SET account_status = $3,
				display_name = $4,
				handle = NULL,
				email = NULL,
				avatar_url = NULL,
				password = '!',
				role = 'normal',
				updated_at = now()
			WHERE id = $1 AND password = $2 AND account_status = 'active'`,
			id,
			checkedPassword.Hash,
			AccountStatusDeleted,
			DeletedDisplayName,
		)
		if err != nil {
			return err
		}
		if result.RowsAffected() == 0 {
			return ErrEditConflict
		}
		if err := revokeUserAccess(ctx, tx, id); err != nil {
			return err
		}
		_, err = tx.Exec(
			ctx,
			`UPDATE game_participants SET display_name_snapshot = $2 WHERE user_id = $1`,
			id,
			DeletedDisplayName,
		)
		return err
	})
}

// GetByEmail finds an account by its email in any letter case. Older databases
// can hold several matches: then the exact spelling wins, and after that the
// oldest account.
func (m UserModel) GetByEmail(email string) (*User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	query := `
	SELECT ` + userColumns + `
	FROM users
	WHERE lower(email) = lower($1)
	ORDER BY email = $1 DESC, created_at, id
	LIMIT 1`
	return scanUser(m.DB.QueryRow(ctx, query, email))
}

// PromoteToAdmin gives an active user the admin role. Unlike a login it never
// guesses between accounts whose emails differ only in case.
func (m UserModel) PromoteToAdmin(ctx context.Context, email string) (*User, error) {
	email = strings.TrimSpace(email)
	var user *User
	err := pgx.BeginFunc(ctx, m.DB, func(tx pgx.Tx) error {
		rows, err := tx.Query(
			ctx,
			`SELECT id, email = $1 FROM users
			WHERE lower(email) = lower($1) AND account_status = 'active'
			FOR UPDATE`,
			email,
		)
		if err != nil {
			return err
		}
		type match struct {
			ID    uuid.UUID
			Exact bool
		}
		matches, err := pgx.CollectRows(rows, pgx.RowToStructByPos[match])
		if err != nil {
			return err
		}
		if exact := slices.IndexFunc(matches, func(m match) bool { return m.Exact }); exact >= 0 {
			matches = matches[exact : exact+1]
		}
		switch len(matches) {
		case 0:
			return ErrRecordNotFound
		case 1:
		default:
			return ErrAmbiguousEmail
		}
		user, err = scanUser(tx.QueryRow(
			ctx,
			`UPDATE users SET role = 'admin', updated_at = now() WHERE id = $1 RETURNING `+userColumns,
			matches[0].ID,
		))
		return err
	})
	if err != nil {
		return nil, err
	}
	return user, nil
}

func (m UserModel) Get(id uuid.UUID) (*User, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	query := `SELECT ` + userColumns + ` FROM users WHERE id = $1`
	return scanUser(m.DB.QueryRow(ctx, query, id))
}

// UserChanges holds the new values of a profile. Nil fields stay unchanged.
type UserChanges struct {
	DisplayName *string
	Handle      *string
	Email       *string
	AvatarURL   *string
	Password    *Password
}

// Update writes only the changed columns, so overlapping updates cannot undo
// each other. With a non-nil checkedPassword it returns ErrEditConflict if the
// password is no longer the one that was checked.
//
// A new password signs the user out everywhere. The returned token, which is
// nil otherwise, keeps the caller signed in.
func (m UserModel) Update(
	id uuid.UUID,
	changes UserChanges,
	checkedPassword *Password,
	tokenTTL time.Duration,
) (*User, *Token, error) {
	var newHash, checkedHash []byte
	var token *Token
	if checkedPassword != nil {
		checkedHash = checkedPassword.Hash
	}
	if changes.Password != nil {
		newHash = changes.Password.Hash
		var err error
		token, err = generateToken(tokenTTL, ScopeAuthentication)
		if err != nil {
			return nil, nil, err
		}
		token.UserID = &id
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	var user *User
	err := pgx.BeginFunc(ctx, m.DB, func(tx pgx.Tx) error {
		if err := claimIdentity(ctx, tx, id, changes.Email, changes.Handle); err != nil {
			return err
		}
		var err error
		user, err = scanUser(tx.QueryRow(
			ctx,
			`UPDATE users
			SET display_name = COALESCE($2, display_name),
				handle = COALESCE($3, handle),
				email = COALESCE($4, email),
				avatar_url = COALESCE($5, avatar_url),
				password = COALESCE($6, password),
				updated_at = now()
			WHERE id = $1
				AND account_status = 'active'
				AND password = COALESCE($7, password)
			RETURNING `+userColumns,
			id,
			changes.DisplayName,
			changes.Handle,
			changes.Email,
			changes.AvatarURL,
			newHash,
			checkedHash,
		))
		if errors.Is(err, ErrRecordNotFound) && checkedPassword != nil {
			return ErrEditConflict
		}
		if err != nil {
			return mapUserError(err)
		}
		if token == nil {
			return nil
		}
		if err := revokeUserAccess(ctx, tx, id); err != nil {
			return err
		}
		return insertToken(ctx, tx, token)
	})
	if err != nil {
		return nil, nil, err
	}
	return user, token, nil
}

// revokeUserAccess removes everything the user could sign in with, except the
// password.
func revokeUserAccess(ctx context.Context, tx pgx.Tx, id uuid.UUID) error {
	if _, err := tx.Exec(ctx, `DELETE FROM tokens WHERE user_id = $1`, id); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `DELETE FROM websocket_tickets WHERE user_id = $1`, id)
	return err
}

func (m UserModel) UpdateAvatar(ctx context.Context, id uuid.UUID, avatarURL string) error {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	result, err := m.DB.Exec(
		ctx,
		`UPDATE users
		SET avatar_url = $2, updated_at = now()
		WHERE id = $1 AND account_status = 'active'`,
		id,
		avatarURL,
	)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrRecordNotFound
	}
	return nil
}

func (m UserModel) GetForToken(tokenScope, tokenPlaintext string) (*User, error) {
	tokenHash := sha256.Sum256([]byte(tokenPlaintext))

	query := `
	SELECT ` + userColumns + `
	FROM users
	INNER JOIN tokens
	ON users.id = tokens.user_id
	WHERE tokens.hash = $1
	AND tokens.scope = $2
	AND tokens.expiry > $3
	AND users.account_status = 'active'`
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return scanUser(m.DB.QueryRow(ctx, query, tokenHash[:], tokenScope, time.Now()))
}
