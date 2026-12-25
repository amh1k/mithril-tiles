package data

import (
	"context"
	"crypto/sha256"
	"errors"
	"net/url"
	"regexp"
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
)

const (
	UserRoleNormal = "normal"
	UserRoleAdmin  = "admin"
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

func (p *Password) Set(plaintextpassword string) error {
	hash, err := bcrypt.GenerateFromPassword([]byte(plaintextpassword), 12)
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

func (m UserModel) Insert(user *User) error {
	query := `
	INSERT INTO users (display_name, handle, email, password, avatar_url)
	VALUES ($1, $2, $3, $4, $5)
	RETURNING id, role, account_status, created_at, updated_at`
	args := []any{user.DisplayName, user.Handle, user.Email, user.Password.Hash, user.AvatarURL}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	err := m.DB.QueryRow(ctx, query, args...).Scan(
		&user.ID,
		&user.Role,
		&user.AccountStatus,
		&user.CreatedAt,
		&user.UpdatedAt,
	)
	if err != nil {
		var pgErr *pgconn.PgError
		switch {
		case errors.As(err, &pgErr) && pgErr.ConstraintName == "users_email_key":
			return ErrDuplicateEmail
		case errors.As(err, &pgErr) && pgErr.ConstraintName == "users_handle_key":
			return ErrDuplicateHandle
		default:
			return err
		}
	}
	return nil
}

func (m UserModel) Delete(id uuid.UUID) error {
	query := `
	DELETE FROM users
	WHERE id = $1`
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	res, err := m.DB.Exec(ctx, query, id)
	if err != nil {
		return err
	}
	rowsAffected := res.RowsAffected()
	if rowsAffected == 0 {
		return ErrRecordNotFound
	}
	return nil

}

func (m UserModel) GetByEmail(email string) (*User, error) {
	query := `
	SELECT id, created_at, role, account_status, avatar_url,display_name, email, password, handle,updated_at
	FROM users
	WHERE email = $1`
	var user User
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	err := m.DB.QueryRow(ctx, query, email).Scan(
		&user.ID,
		&user.CreatedAt,
		&user.Role,
		&user.AccountStatus,
		&user.AvatarURL,
		&user.DisplayName,
		&user.Email,
		&user.Password.Hash,
		&user.Handle,
		&user.UpdatedAt,
	)
	if err != nil {
		switch {

		case errors.Is(err, pgx.ErrNoRows):
			return nil, ErrRecordNotFound
		default:
			return nil, err
		}

	}
	return &user, nil
}

func (m UserModel) Get(id uuid.UUID) (*User, error) {
	query := `
	SELECT id, created_at, role, account_status, avatar_url,display_name, email, password, handle,updated_at
	FROM users
	WHERE id = $1`
	var user User
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	err := m.DB.QueryRow(ctx, query, id).Scan(
		&user.ID,
		&user.CreatedAt,
		&user.Role,
		&user.AccountStatus,
		&user.AvatarURL,
		&user.DisplayName,
		&user.Email,
		&user.Password.Hash,
		&user.Handle,
		&user.UpdatedAt,
	)
	if err != nil {
		switch {

		case errors.Is(err, pgx.ErrNoRows):
			return nil, ErrRecordNotFound
		default:
			return nil, err
		}

	}
	return &user, nil

}

func (m UserModel) Update(user *User) error {
	query := `
	UPDATE users
	SET display_name = $1,
		handle = $2,
		email = $3,
		password = $4,
		avatar_url = $5,
		updated_at = now()
	WHERE id = $6
	RETURNING updated_at`

	args := []any{
		user.DisplayName,
		user.Handle,
		user.Email,
		user.Password.Hash,
		user.AvatarURL,
		user.ID,
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	err := m.DB.QueryRow(ctx, query, args...).Scan(&user.UpdatedAt)
	if err != nil {
		var pgErr *pgconn.PgError
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrRecordNotFound
		case errors.As(err, &pgErr) && pgErr.ConstraintName == "users_email_key":
			return ErrDuplicateEmail
		case errors.As(err, &pgErr) && pgErr.ConstraintName == "users_handle_key":
			return ErrDuplicateHandle
		default:
			return err
		}
	}

	return nil
}

func (m UserModel) UpdateAvatar(ctx context.Context, id uuid.UUID, avatarURL string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	user, err := m.Get(id)
	if err != nil {
		return err
	}
	user.AvatarURL = avatarURL
	if err := ctx.Err(); err != nil {
		return err
	}
	return m.Update(user)
}

func (m UserModel) GetForToken(tokenScope, tokenPlaintext string) (*User, error) {
	tokenHash := sha256.Sum256([]byte(tokenPlaintext))

	query := `
	SELECT id, created_at, role, account_status, avatar_url,display_name, email, password, handle,updated_at
	FROM users
	INNER JOIN tokens
	ON users.id = tokens.user_id
	WHERE tokens.hash = $1
	AND tokens.scope = $2
	AND tokens.expiry > $3
	AND users.account_status = 'active'`
	args := []any{tokenHash[:], tokenScope, time.Now()}

	var user User
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	err := m.DB.QueryRow(ctx, query, args...).Scan(
		&user.ID,
		&user.CreatedAt,
		&user.Role,
		&user.AccountStatus,
		&user.AvatarURL,
		&user.DisplayName,
		&user.Email,
		&user.Password.Hash,
		&user.Handle,
		&user.UpdatedAt,
	)
	if err != nil {
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return nil, ErrRecordNotFound
		default:
			return nil, err
		}
	}
	return &user, nil

}
