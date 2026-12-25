package data

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"mithrilTiles.abdulmoiz.net/internal/validator"
)

var (
	ErrDuplicateWordPackSlug = errors.New("duplicate word pack slug")
	ErrWordPackInUse         = errors.New("word pack is referenced by game history")
	wordPackSlugRX           = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
)

type WordPackModel struct {
	DB *pgxpool.Pool
}

type WordPack struct {
	ID          uuid.UUID `json:"id"`
	Name        string    `json:"name"`
	Slug        string    `json:"slug"`
	Description string    `json:"description"`
	IsActive    bool      `json:"is_active"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
	WordCount   int       `json:"word_count"`
}

const wordPackColumns = `
	word_packs.id,
	word_packs.name,
	word_packs.slug,
	word_packs.description,
	word_packs.is_active,
	word_packs.created_at,
	word_packs.updated_at,
	(SELECT count(*) FROM words WHERE words.word_pack_id = word_packs.id)`

func scanWordPack(row pgx.Row) (*WordPack, error) {
	var wordPack WordPack
	err := row.Scan(
		&wordPack.ID,
		&wordPack.Name,
		&wordPack.Slug,
		&wordPack.Description,
		&wordPack.IsActive,
		&wordPack.CreatedAt,
		&wordPack.UpdatedAt,
		&wordPack.WordCount,
	)
	if err != nil {
		return nil, err
	}
	return &wordPack, nil
}

func ValidateWordPack(v *validator.Validator, wordPack *WordPack) {
	v.Check(strings.TrimSpace(wordPack.Name) != "", "name", "must be provided")
	v.Check(len(wordPack.Name) <= 100, "name", "must not be more than 100 bytes long")
	v.Check(validator.SingleLine(wordPack.Name), "name", "must not contain control characters")

	v.Check(strings.TrimSpace(wordPack.Slug) != "", "slug", "must be provided")
	v.Check(len(wordPack.Slug) <= 100, "slug", "must not be more than 100 bytes long")
	v.Check(validator.Matches(wordPack.Slug, wordPackSlugRX), "slug", "must contain only lowercase letters, numbers, and single hyphens")

	v.Check(len(wordPack.Description) <= 500, "description", "must not be more than 500 bytes long")
	v.Check(validator.MultiLine(wordPack.Description), "description", "must not contain control characters")
}

func (m WordPackModel) Insert(wordPack *WordPack) error {
	query := `
	INSERT INTO word_packs (name, slug, description, is_active)
	VALUES ($1, $2, $3, $4)
	RETURNING id, created_at, updated_at`

	args := []any{
		wordPack.Name,
		wordPack.Slug,
		wordPack.Description,
		wordPack.IsActive,
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	err := m.DB.QueryRow(ctx, query, args...).Scan(
		&wordPack.ID,
		&wordPack.CreatedAt,
		&wordPack.UpdatedAt,
	)
	if err != nil {
		return mapWordPackError(err)
	}

	return nil
}

func (m WordPackModel) Get(id uuid.UUID) (*WordPack, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	query := `SELECT ` + wordPackColumns + ` FROM word_packs WHERE id = $1`
	wordPack, err := scanWordPack(m.DB.QueryRow(ctx, query, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrRecordNotFound
	}
	return wordPack, err
}

// GetAll returns the word packs ordered by name. The result is never nil.
func (m WordPackModel) GetAll(includeInactive bool) ([]*WordPack, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	query := `
	SELECT ` + wordPackColumns + `
	FROM word_packs
	WHERE is_active OR $1
	ORDER BY name, id`
	rows, err := m.DB.Query(ctx, query, includeInactive)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	wordPacks := []*WordPack{}
	for rows.Next() {
		wordPack, err := scanWordPack(rows)
		if err != nil {
			return nil, err
		}
		wordPacks = append(wordPacks, wordPack)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return wordPacks, nil
}

func (m WordPackModel) Update(wordPack *WordPack) error {
	query := `
	UPDATE word_packs
	SET name = $1,
		slug = $2,
		description = $3,
		is_active = $4,
		updated_at = now()
	WHERE id = $5
	RETURNING updated_at`

	args := []any{
		wordPack.Name,
		wordPack.Slug,
		wordPack.Description,
		wordPack.IsActive,
		wordPack.ID,
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	err := m.DB.QueryRow(ctx, query, args...).Scan(&wordPack.UpdatedAt)
	if err != nil {
		return mapWordPackError(err)
	}

	return nil
}

func (m WordPackModel) Delete(id uuid.UUID) error {
	query := `
	DELETE FROM word_packs
	WHERE id = $1`

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	result, err := m.DB.Exec(ctx, query, id)
	if err != nil {
		if isForeignKeyViolation(err) {
			return ErrWordPackInUse
		}
		return err
	}

	if result.RowsAffected() == 0 {
		return ErrRecordNotFound
	}

	return nil
}

func mapWordPackError(err error) error {
	var pgErr *pgconn.PgError

	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return ErrRecordNotFound
	case errors.As(err, &pgErr) && pgErr.ConstraintName == "word_packs_slug_key":
		return ErrDuplicateWordPackSlug
	default:
		return err
	}
}

func isForeignKeyViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23503"
}
