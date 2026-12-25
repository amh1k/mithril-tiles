package main

import (
	"container/list"
	"crypto/sha256"
	"crypto/subtle"
	"fmt"
	"math"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

const (
	rateLimiterClientTTL       = 3 * time.Minute
	rateLimiterMaxClientTTL    = 24 * time.Hour
	rateLimiterCleanupInterval = time.Minute
	rateLimiterMaxClients      = 50_000

	bffSecretHeader        = "X-Mithril-BFF-Secret"
	bffClientIPHeader      = "X-Mithril-Client-IP"
	minimumBFFSecretLength = 32
	accountLimiterRPS      = 0.2
	accountLimiterBurst    = 5
	roomLimiterRPS         = 2
	roomLimiterBurst       = 10

	// One address may try 10 passwords for an account, then 1 per minute. That
	// is far below what an account accepts from all addresses together, so a
	// single address cannot keep the owner out.
	passwordLimiterRPS       = 1.0 / 60
	passwordLimiterMaxFailed = 10
	// All addresses together may try 100, then 5 per minute: about 7300 on the
	// first day and 7200 on each later one.
	accountPasswordLimiterRPS   = 5.0 / 60
	accountPasswordLimiterBurst = 100
)

type rateLimitClient struct {
	key      string
	limiter  *rate.Limiter
	lastSeen time.Time
}

// clientRateLimiter keeps one token bucket per key. The number of buckets is
// bounded: when it is full, the least recently used bucket is dropped, so new
// clients are never refused because of other clients.
type clientRateLimiter struct {
	mu              sync.Mutex
	clients         map[string]*list.Element
	recent          *list.List // most recently seen first
	maxClients      int
	rps             rate.Limit
	burst           int
	clientTTL       time.Duration
	cleanupInterval time.Duration
	lastCleanup     time.Time
	now             func() time.Time
}

func newClientRateLimiter(rps float64, burst int) *clientRateLimiter {
	// Never forget a bucket before it could have refilled, otherwise waiting
	// for the cleanup would be quicker than waiting for the limit.
	clientTTL := rateLimiterClientTTL
	if refillSeconds := float64(burst) / rps; refillSeconds > clientTTL.Seconds() {
		clientTTL = time.Duration(
			math.Min(refillSeconds, rateLimiterMaxClientTTL.Seconds()) * float64(time.Second),
		)
	}
	return &clientRateLimiter{
		clients:         make(map[string]*list.Element),
		recent:          list.New(),
		maxClients:      rateLimiterMaxClients,
		rps:             rate.Limit(rps),
		burst:           burst,
		clientTTL:       clientTTL,
		cleanupInterval: rateLimiterCleanupInterval,
		now:             time.Now,
	}
}

// allow takes one token from the bucket of the key. A nil limiter allows
// everything.
func (l *clientRateLimiter) allow(key string) (bool, time.Duration) {
	if l == nil {
		return true, 0
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if l.lastCleanup.IsZero() || now.Sub(l.lastCleanup) >= l.cleanupInterval {
		for oldest := l.recent.Back(); oldest != nil; oldest = l.recent.Back() {
			if now.Sub(oldest.Value.(*rateLimitClient).lastSeen) <= l.clientTTL {
				break
			}
			l.remove(oldest)
		}
		l.lastCleanup = now
	}

	element, found := l.clients[key]
	if found {
		l.recent.MoveToFront(element)
	} else {
		if len(l.clients) >= l.maxClients {
			l.remove(l.recent.Back())
		}
		element = l.recent.PushFront(&rateLimitClient{
			key:     key,
			limiter: rate.NewLimiter(l.rps, l.burst),
		})
		l.clients[key] = element
	}
	client := element.Value.(*rateLimitClient)
	client.lastSeen = now

	if client.limiter.AllowN(now, 1) {
		return true, 0
	}

	missingTokens := math.Max(1-client.limiter.TokensAt(now), 0)
	retryAfter := time.Duration(
		(missingTokens / float64(l.rps)) * float64(time.Second),
	)
	if retryAfter < time.Millisecond {
		retryAfter = time.Millisecond
	}
	return false, retryAfter
}

// reset gives the key a full bucket again.
func (l *clientRateLimiter) reset(key string) {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if element, found := l.clients[key]; found {
		l.remove(element)
	}
}

func (l *clientRateLimiter) remove(element *list.Element) {
	client := l.recent.Remove(element).(*rateLimitClient)
	delete(l.clients, client.key)
}

// rateLimitAddress returns the key that identifies the client of a request
// that is not signed in. The website's server may state the client address, but
// only when it proves its identity with the shared secret.
func (app *application) rateLimitAddress(r *http.Request) string {
	if address, ok := bffClientAddress(r, app.config.limiter.bffSharedSecret); ok {
		return addressKey(address)
	}
	address, err := netip.ParseAddr(clientIP(r, app.config.limiter.trustedProxies))
	if err != nil {
		return "unknown"
	}
	return addressKey(address)
}

func bffClientAddress(r *http.Request, sharedSecret string) (netip.Addr, bool) {
	if len(sharedSecret) < minimumBFFSecretLength {
		return netip.Addr{}, false
	}
	// Compare hashes so that the length of the secret does not affect timing.
	want := sha256.Sum256([]byte(sharedSecret))
	got := sha256.Sum256([]byte(r.Header.Get(bffSecretHeader)))
	if subtle.ConstantTimeCompare(want[:], got[:]) != 1 {
		return netip.Addr{}, false
	}
	addresses := r.Header.Values(bffClientIPHeader)
	if len(addresses) != 1 {
		return netip.Addr{}, false
	}
	address, err := netip.ParseAddr(strings.TrimSpace(addresses[0]))
	return address, err == nil
}

// addressKey groups IPv6 clients by /64, because one client usually controls
// all addresses in it.
func addressKey(address netip.Addr) string {
	address = address.Unmap().WithZone("")
	if address.Is6() {
		return netip.PrefixFrom(address, 64).Masked().String()
	}
	return address.String()
}

// passwordAttemptKey identifies in a password limiter whose password is tried,
// and by whom. Hashing keeps the key small, whatever a client sends. Only the
// last part may contain NUL characters.
func passwordAttemptKey(parts ...string) string {
	hash := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	return string(hash[:])
}

// allowLoginAttempt applies the limit of the address first. Attempts that it
// blocks do not count for the account, whose limit only stops guessing from many
// addresses. Attempts count whether or not the account exists. Reset the
// returned key in the password limiter after a correct password.
func (app *application) allowLoginAttempt(w http.ResponseWriter, r *http.Request, email string) (key string, allowed bool) {
	key = passwordAttemptKey("login", app.rateLimitAddress(r), email)
	if !app.allowPasswordAttempt(w, r, app.passwordLimiter, key) {
		return key, false
	}
	return key, app.allowPasswordAttempt(w, r, app.accountPasswordLimiter, passwordAttemptKey("login", email))
}

// allowPasswordAttempt counts an attempt before the password is checked, so
// that simultaneous guesses count too.
func (app *application) allowPasswordAttempt(
	w http.ResponseWriter,
	r *http.Request,
	limiter *clientRateLimiter,
	key string,
) bool {
	if !app.config.limiter.enabled {
		return true
	}
	allowed, retryAfter := limiter.allow(key)
	if !allowed {
		app.rateLimitedResponse(w, r, retryAfter)
	}
	return allowed
}

func retryAfterSeconds(retryAfter time.Duration) int {
	seconds := int(math.Ceil(retryAfter.Seconds()))
	if seconds < 1 {
		return 1
	}
	return seconds
}

func validateLimiterConfig(cfg config) error {
	if !cfg.limiter.enabled {
		return nil
	}
	if cfg.limiter.rps <= 0 ||
		math.IsNaN(cfg.limiter.rps) ||
		math.IsInf(cfg.limiter.rps, 0) {
		return fmt.Errorf("limiter-rps must be a finite value greater than zero")
	}
	if cfg.limiter.burst <= 0 {
		return fmt.Errorf("limiter-burst must be greater than zero")
	}
	return nil
}

func validateBFFSharedSecret(secret string) error {
	if secret != "" && len(secret) < minimumBFFSecretLength {
		return fmt.Errorf(
			"BFF_SHARED_SECRET must be at least %d characters long",
			minimumBFFSecretLength,
		)
	}
	return nil
}

func parseTrustedProxyCIDRs(value string) ([]netip.Prefix, error) {
	values := strings.Fields(strings.ReplaceAll(value, ",", " "))
	prefixes := make([]netip.Prefix, 0, len(values))

	for _, value := range values {
		prefix, err := netip.ParsePrefix(value)
		if err != nil {
			return nil, fmt.Errorf(
				"invalid trusted proxy CIDR %q: use CIDR notation such as 10.0.0.0/8",
				value,
			)
		}
		prefixes = append(prefixes, prefix.Masked())
	}
	return prefixes, nil
}

func clientIP(r *http.Request, trustedProxies []netip.Prefix) string {
	remoteIP := parseRemoteIP(r.RemoteAddr)
	if !isTrustedProxy(remoteIP, trustedProxies) {
		return remoteIP.String()
	}

	forwardedFor := r.Header.Values("X-Forwarded-For")
	if len(forwardedFor) > 0 {
		chain := strings.Split(strings.Join(forwardedFor, ","), ",")
		current := remoteIP
		for i := len(chain) - 1; i >= 0; i-- {
			candidate, err := netip.ParseAddr(strings.TrimSpace(chain[i]))
			if err != nil {
				return remoteIP.String()
			}
			candidate = candidate.Unmap()
			current = candidate
			if !isTrustedProxy(candidate, trustedProxies) {
				return candidate.String()
			}
		}
		return current.String()
	}

	realIP, err := netip.ParseAddr(strings.TrimSpace(r.Header.Get("X-Real-IP")))
	if err == nil {
		return realIP.Unmap().String()
	}
	return remoteIP.String()
}

func parseRemoteIP(remoteAddress string) netip.Addr {
	host, _, err := net.SplitHostPort(remoteAddress)
	if err != nil {
		host = remoteAddress
	}
	ip, err := netip.ParseAddr(strings.TrimSpace(host))
	if err != nil {
		return netip.Addr{}
	}
	return ip.Unmap()
}

func isTrustedProxy(ip netip.Addr, trustedProxies []netip.Prefix) bool {
	if !ip.IsValid() {
		return false
	}
	for _, prefix := range trustedProxies {
		if prefix.Contains(ip) {
			return true
		}
	}
	return false
}
