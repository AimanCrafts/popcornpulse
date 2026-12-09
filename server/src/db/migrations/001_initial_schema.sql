-- PopcornPulse initial schema (PostgreSQL 14+)
-- Integrity rules live in the database, not only in application code:
--   * CHECK constraints bound every user-supplied column
--   * a partial unique index makes double-booking a seat impossible
--   * an exclusion constraint prevents overlapping showtimes in one auditorium
--   * money is stored as integer cents

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE FUNCTION pp_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

CREATE FUNCTION pp_array_to_text(text[]) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT array_to_string($1, ' ') $$;

-- ---------------------------------------------------------------------------
-- Identity & access
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email                 text NOT NULL,
  email_verified_at     timestamptz,
  password_hash         text,           -- NULL = password login disabled
  full_name             text NOT NULL,
  phone                 text,
  role                  text NOT NULL DEFAULT 'customer',
  is_active             boolean NOT NULL DEFAULT true,
  failed_login_attempts integer NOT NULL DEFAULT 0,
  locked_until          timestamptz,
  password_changed_at   timestamptz NOT NULL DEFAULT now(),
  last_login_at         timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_format CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254 AND email LIKE '%_@_%'),
  CONSTRAINT users_full_name_len CHECK (char_length(full_name) BETWEEN 1 AND 80),
  CONSTRAINT users_phone_format CHECK (phone IS NULL OR phone ~ '^\+?[0-9 ()-]{6,20}$'),
  CONSTRAINT users_role_valid CHECK (role IN ('customer', 'staff', 'admin')),
  CONSTRAINT users_failed_attempts_nonneg CHECK (failed_login_attempts >= 0)
);
CREATE UNIQUE INDEX users_email_key ON users (email);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION pp_set_updated_at();

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash   bytea NOT NULL,
  ip           inet,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  CONSTRAINT sessions_token_hash_len CHECK (octet_length(token_hash) = 32),
  CONSTRAINT sessions_user_agent_len CHECK (user_agent IS NULL OR char_length(user_agent) <= 512)
);
CREATE UNIQUE INDEX sessions_token_hash_key ON sessions (token_hash);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);

CREATE TABLE auth_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose    text NOT NULL,
  token_hash bytea NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_tokens_purpose_valid CHECK (purpose IN ('verify_email', 'reset_password')),
  CONSTRAINT auth_tokens_token_hash_len CHECK (octet_length(token_hash) = 32)
);
CREATE UNIQUE INDEX auth_tokens_token_hash_key ON auth_tokens (token_hash);
CREATE INDEX auth_tokens_user_purpose_idx ON auth_tokens (user_id, purpose);

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
CREATE TABLE movies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug               text NOT NULL,
  title              text NOT NULL,
  tagline            text,
  synopsis           text NOT NULL,
  poster_url         text,
  backdrop_url       text,
  trailer_youtube_id text,
  runtime_minutes    integer NOT NULL,
  release_date       date,
  age_rating         text NOT NULL DEFAULT 'NR',
  director           text,
  cast_members       text[] NOT NULL DEFAULT '{}',
  genres             text[] NOT NULL DEFAULT '{}',
  status             text NOT NULL DEFAULT 'coming_soon',
  is_featured        boolean NOT NULL DEFAULT false,
  critic_score       smallint,
  search_vector      tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', title), 'A') ||
    setweight(to_tsvector('simple', coalesce(director, '') || ' ' || pp_array_to_text(cast_members) || ' ' || pp_array_to_text(genres)), 'B') ||
    setweight(to_tsvector('english', coalesce(tagline, '') || ' ' || synopsis), 'C')
  ) STORED,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT movies_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 120),
  CONSTRAINT movies_title_len CHECK (char_length(title) BETWEEN 1 AND 200),
  CONSTRAINT movies_tagline_len CHECK (tagline IS NULL OR char_length(tagline) <= 300),
  CONSTRAINT movies_synopsis_len CHECK (char_length(synopsis) BETWEEN 1 AND 4000),
  CONSTRAINT movies_poster_https CHECK (poster_url IS NULL OR (poster_url ~ '^https://' AND char_length(poster_url) <= 2048)),
  CONSTRAINT movies_backdrop_https CHECK (backdrop_url IS NULL OR (backdrop_url ~ '^https://' AND char_length(backdrop_url) <= 2048)),
  CONSTRAINT movies_trailer_format CHECK (trailer_youtube_id IS NULL OR trailer_youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  CONSTRAINT movies_runtime_range CHECK (runtime_minutes BETWEEN 1 AND 600),
  CONSTRAINT movies_age_rating_valid CHECK (age_rating IN ('G', 'PG', 'PG-13', 'R', 'NC-17', 'NR')),
  CONSTRAINT movies_director_len CHECK (director IS NULL OR char_length(director) <= 200),
  CONSTRAINT movies_cast_size CHECK (cardinality(cast_members) <= 30),
  CONSTRAINT movies_genres_size CHECK (cardinality(genres) <= 8),
  CONSTRAINT movies_status_valid CHECK (status IN ('now_showing', 'coming_soon', 'archived')),
  CONSTRAINT movies_critic_score_range CHECK (critic_score IS NULL OR critic_score BETWEEN 0 AND 100)
);
CREATE UNIQUE INDEX movies_slug_key ON movies (slug);
CREATE INDEX movies_status_idx ON movies (status);
CREATE INDEX movies_search_idx ON movies USING gin (search_vector);
CREATE INDEX movies_genres_idx ON movies USING gin (genres);
CREATE TRIGGER movies_updated_at BEFORE UPDATE ON movies FOR EACH ROW EXECUTE FUNCTION pp_set_updated_at();

CREATE TABLE cinemas (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         text NOT NULL,
  name         text NOT NULL,
  address_line text NOT NULL,
  city         text NOT NULL,
  timezone     text NOT NULL,
  phone        text,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cinemas_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 80),
  CONSTRAINT cinemas_name_len CHECK (char_length(name) BETWEEN 1 AND 120),
  CONSTRAINT cinemas_address_len CHECK (char_length(address_line) BETWEEN 1 AND 200),
  CONSTRAINT cinemas_city_len CHECK (char_length(city) BETWEEN 1 AND 100),
  CONSTRAINT cinemas_timezone_len CHECK (char_length(timezone) BETWEEN 1 AND 64),
  CONSTRAINT cinemas_phone_format CHECK (phone IS NULL OR phone ~ '^\+?[0-9 ()-]{6,20}$')
);
CREATE UNIQUE INDEX cinemas_slug_key ON cinemas (slug);
CREATE TRIGGER cinemas_updated_at BEFORE UPDATE ON cinemas FOR EACH ROW EXECUTE FUNCTION pp_set_updated_at();

CREATE TABLE auditoriums (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cinema_id  uuid NOT NULL REFERENCES cinemas (id) ON DELETE RESTRICT,
  name       text NOT NULL,
  format     text NOT NULL,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auditoriums_name_len CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT auditoriums_format_len CHECK (char_length(format) BETWEEN 1 AND 40)
);
CREATE UNIQUE INDEX auditoriums_cinema_name_key ON auditoriums (cinema_id, name);
CREATE TRIGGER auditoriums_updated_at BEFORE UPDATE ON auditoriums FOR EACH ROW EXECUTE FUNCTION pp_set_updated_at();

CREATE TABLE seats (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auditorium_id uuid NOT NULL REFERENCES auditoriums (id) ON DELETE CASCADE,
  row_label     text NOT NULL,
  seat_number   smallint NOT NULL,
  seat_type     text NOT NULL DEFAULT 'standard',
  grid_row      smallint NOT NULL,
  grid_col      smallint NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  CONSTRAINT seats_row_label_format CHECK (row_label ~ '^[A-Z]{1,2}$'),
  CONSTRAINT seats_number_range CHECK (seat_number BETWEEN 1 AND 99),
  CONSTRAINT seats_type_valid CHECK (seat_type IN ('standard', 'premium', 'vip', 'accessible')),
  CONSTRAINT seats_grid_range CHECK (grid_row BETWEEN 1 AND 60 AND grid_col BETWEEN 1 AND 80)
);
CREATE UNIQUE INDEX seats_label_key ON seats (auditorium_id, row_label, seat_number);
CREATE UNIQUE INDEX seats_grid_key ON seats (auditorium_id, grid_row, grid_col);

CREATE TABLE showtimes (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id             uuid NOT NULL REFERENCES movies (id) ON DELETE RESTRICT,
  auditorium_id        uuid NOT NULL REFERENCES auditoriums (id) ON DELETE RESTRICT,
  starts_at            timestamptz NOT NULL,
  ends_at              timestamptz NOT NULL,
  language             text NOT NULL DEFAULT 'English',
  subtitles            text,
  price_standard_cents integer NOT NULL,
  price_premium_cents  integer NOT NULL,
  price_vip_cents      integer NOT NULL,
  status               text NOT NULL DEFAULT 'scheduled',
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT showtimes_time_order CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '12 hours'),
  CONSTRAINT showtimes_language_len CHECK (char_length(language) BETWEEN 1 AND 40),
  CONSTRAINT showtimes_subtitles_len CHECK (subtitles IS NULL OR char_length(subtitles) <= 40),
  CONSTRAINT showtimes_prices_range CHECK (
    price_standard_cents BETWEEN 0 AND 100000 AND
    price_premium_cents BETWEEN 0 AND 100000 AND
    price_vip_cents BETWEEN 0 AND 100000
  ),
  CONSTRAINT showtimes_status_valid CHECK (status IN ('scheduled', 'cancelled')),
  CONSTRAINT showtimes_no_overlap EXCLUDE USING gist (
    auditorium_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status = 'scheduled')
);
CREATE INDEX showtimes_starts_at_idx ON showtimes (starts_at);
CREATE INDEX showtimes_movie_starts_idx ON showtimes (movie_id, starts_at);
CREATE TRIGGER showtimes_updated_at BEFORE UPDATE ON showtimes FOR EACH ROW EXECUTE FUNCTION pp_set_updated_at();

CREATE TABLE concessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  category    text NOT NULL,
  price_cents integer NOT NULL,
  calories    integer,
  dietary     text[] NOT NULL DEFAULT '{}',
  badge       text,
  image_url   text,
  is_available boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT concessions_name_len CHECK (char_length(name) BETWEEN 1 AND 100),
  CONSTRAINT concessions_description_len CHECK (char_length(description) <= 500),
  CONSTRAINT concessions_category_valid CHECK (category IN ('Popcorn', 'Beverages', 'Snacks', 'Combos', 'Desserts')),
  CONSTRAINT concessions_price_range CHECK (price_cents BETWEEN 0 AND 100000),
  CONSTRAINT concessions_calories_range CHECK (calories IS NULL OR calories BETWEEN 0 AND 10000),
  CONSTRAINT concessions_dietary_size CHECK (cardinality(dietary) <= 8),
  CONSTRAINT concessions_badge_len CHECK (badge IS NULL OR char_length(badge) <= 40),
  CONSTRAINT concessions_image_https CHECK (image_url IS NULL OR (image_url ~ '^https://' AND char_length(image_url) <= 2048))
);
CREATE UNIQUE INDEX concessions_name_key ON concessions (lower(name));
CREATE TRIGGER concessions_updated_at BEFORE UPDATE ON concessions FOR EACH ROW EXECUTE FUNCTION pp_set_updated_at();

-- ---------------------------------------------------------------------------
-- Reservations & payments
-- ---------------------------------------------------------------------------
CREATE TABLE bookings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference           text NOT NULL,
  user_id             uuid REFERENCES users (id) ON DELETE SET NULL,
  showtime_id         uuid NOT NULL REFERENCES showtimes (id) ON DELETE RESTRICT,
  status              text NOT NULL DEFAULT 'held',
  hold_expires_at     timestamptz,
  contact_name        text,
  contact_email       text,
  contact_phone       text,
  tickets_cents       integer NOT NULL DEFAULT 0,
  concessions_cents   integer NOT NULL DEFAULT 0,
  fees_cents          integer NOT NULL DEFAULT 0,
  total_cents         integer NOT NULL DEFAULT 0,
  refunded_cents      integer NOT NULL DEFAULT 0,
  currency            char(3) NOT NULL DEFAULT 'USD',
  confirmed_at        timestamptz,
  cancelled_at        timestamptz,
  cancellation_reason text,
  checked_in_at       timestamptz,
  checked_in_by       uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bookings_reference_format CHECK (reference ~ '^PP-[A-HJ-NP-Z2-9]{8}$'),
  CONSTRAINT bookings_status_valid CHECK (status IN ('held', 'confirmed', 'cancelled', 'expired')),
  CONSTRAINT bookings_hold_has_expiry CHECK (status <> 'held' OR hold_expires_at IS NOT NULL),
  CONSTRAINT bookings_confirmed_complete CHECK (
    status <> 'confirmed' OR (confirmed_at IS NOT NULL AND contact_name IS NOT NULL AND contact_email IS NOT NULL)
  ),
  CONSTRAINT bookings_cancelled_has_time CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL),
  CONSTRAINT bookings_amounts_nonneg CHECK (tickets_cents >= 0 AND concessions_cents >= 0 AND fees_cents >= 0 AND refunded_cents >= 0),
  CONSTRAINT bookings_total_consistent CHECK (total_cents = tickets_cents + concessions_cents + fees_cents),
  CONSTRAINT bookings_refund_bounded CHECK (refunded_cents <= total_cents),
  CONSTRAINT bookings_contact_name_len CHECK (contact_name IS NULL OR char_length(contact_name) BETWEEN 1 AND 80),
  CONSTRAINT bookings_contact_email_len CHECK (contact_email IS NULL OR char_length(contact_email) BETWEEN 3 AND 254),
  CONSTRAINT bookings_contact_phone_format CHECK (contact_phone IS NULL OR contact_phone ~ '^\+?[0-9 ()-]{6,20}$'),
  CONSTRAINT bookings_cancellation_reason_len CHECK (cancellation_reason IS NULL OR char_length(cancellation_reason) <= 300),
  CONSTRAINT bookings_currency_format CHECK (currency ~ '^[A-Z]{3}$')
);
CREATE UNIQUE INDEX bookings_reference_key ON bookings (reference);
CREATE INDEX bookings_user_created_idx ON bookings (user_id, created_at DESC);
CREATE INDEX bookings_showtime_idx ON bookings (showtime_id);
CREATE INDEX bookings_status_created_idx ON bookings (status, created_at DESC);
CREATE INDEX bookings_hold_expiry_idx ON bookings (hold_expires_at) WHERE status = 'held';
CREATE TRIGGER bookings_updated_at BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION pp_set_updated_at();

CREATE TABLE booking_seats (
  booking_id  uuid NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  showtime_id uuid NOT NULL REFERENCES showtimes (id) ON DELETE RESTRICT,
  seat_id     uuid NOT NULL REFERENCES seats (id) ON DELETE RESTRICT,
  seat_type   text NOT NULL,
  price_cents integer NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  PRIMARY KEY (booking_id, seat_id),
  CONSTRAINT booking_seats_price_nonneg CHECK (price_cents >= 0),
  CONSTRAINT booking_seats_type_valid CHECK (seat_type IN ('standard', 'premium', 'vip', 'accessible'))
);
-- The core double-booking guarantee: one active claim per seat per showtime.
CREATE UNIQUE INDEX booking_seats_active_claim_key ON booking_seats (showtime_id, seat_id) WHERE is_active;

-- Defence in depth: a seat can only be claimed for a showtime in its own auditorium.
CREATE FUNCTION pp_booking_seat_matches_auditorium() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM seats s JOIN showtimes st ON st.auditorium_id = s.auditorium_id
    WHERE s.id = NEW.seat_id AND st.id = NEW.showtime_id
  ) THEN
    RAISE EXCEPTION 'seat % does not belong to the auditorium of showtime %', NEW.seat_id, NEW.showtime_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER booking_seats_auditorium_check BEFORE INSERT ON booking_seats
  FOR EACH ROW EXECUTE FUNCTION pp_booking_seat_matches_auditorium();

CREATE TABLE booking_concessions (
  booking_id       uuid NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  concession_id    uuid NOT NULL REFERENCES concessions (id) ON DELETE RESTRICT,
  name             text NOT NULL,
  quantity         smallint NOT NULL,
  unit_price_cents integer NOT NULL,
  PRIMARY KEY (booking_id, concession_id),
  CONSTRAINT booking_concessions_quantity_range CHECK (quantity BETWEEN 1 AND 20),
  CONSTRAINT booking_concessions_price_nonneg CHECK (unit_price_cents >= 0)
);

CREATE TABLE payments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id     uuid NOT NULL REFERENCES bookings (id) ON DELETE RESTRICT,
  provider       text NOT NULL,
  provider_ref   text NOT NULL,
  kind           text NOT NULL,
  amount_cents   integer NOT NULL,
  currency       char(3) NOT NULL,
  status         text NOT NULL,
  failure_reason text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payments_kind_valid CHECK (kind IN ('charge', 'refund')),
  CONSTRAINT payments_status_valid CHECK (status IN ('succeeded', 'failed')),
  CONSTRAINT payments_amount_nonneg CHECK (amount_cents >= 0),
  CONSTRAINT payments_failure_reason_len CHECK (failure_reason IS NULL OR char_length(failure_reason) <= 200)
);
CREATE UNIQUE INDEX payments_provider_ref_key ON payments (provider, provider_ref);
CREATE INDEX payments_booking_idx ON payments (booking_id);

-- ---------------------------------------------------------------------------
-- Community
-- ---------------------------------------------------------------------------
CREATE TABLE reviews (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id             uuid NOT NULL REFERENCES movies (id) ON DELETE CASCADE,
  user_id              uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  rating_story         smallint NOT NULL,
  rating_visuals       smallint NOT NULL,
  rating_sound         smallint NOT NULL,
  rating_entertainment smallint NOT NULL,
  pulse_score          smallint GENERATED ALWAYS AS (
    round((rating_story * 0.30 + rating_visuals * 0.25 + rating_sound * 0.20 + rating_entertainment * 0.25) * 20)::smallint
  ) STORED,
  headline             text NOT NULL,
  body                 text NOT NULL,
  contains_spoilers    boolean NOT NULL DEFAULT false,
  tags                 text[] NOT NULL DEFAULT '{}',
  verified_viewer      boolean NOT NULL DEFAULT false,
  status               text NOT NULL DEFAULT 'published',
  helpful_count        integer NOT NULL DEFAULT 0,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reviews_ratings_range CHECK (
    rating_story BETWEEN 1 AND 5 AND rating_visuals BETWEEN 1 AND 5 AND
    rating_sound BETWEEN 1 AND 5 AND rating_entertainment BETWEEN 1 AND 5
  ),
  CONSTRAINT reviews_headline_len CHECK (char_length(headline) BETWEEN 3 AND 120),
  CONSTRAINT reviews_body_len CHECK (char_length(body) BETWEEN 20 AND 4000),
  CONSTRAINT reviews_tags_size CHECK (cardinality(tags) <= 5),
  CONSTRAINT reviews_status_valid CHECK (status IN ('published', 'hidden')),
  CONSTRAINT reviews_helpful_nonneg CHECK (helpful_count >= 0)
);
CREATE UNIQUE INDEX reviews_movie_user_key ON reviews (movie_id, user_id);
CREATE INDEX reviews_movie_created_idx ON reviews (movie_id, created_at DESC);
CREATE INDEX reviews_created_idx ON reviews (created_at DESC);
CREATE TRIGGER reviews_updated_at BEFORE UPDATE ON reviews FOR EACH ROW EXECUTE FUNCTION pp_set_updated_at();

CREATE TABLE review_votes (
  review_id  uuid NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (review_id, user_id)
);
CREATE INDEX review_votes_user_idx ON review_votes (user_id);

CREATE FUNCTION pp_review_votes_count() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE reviews SET helpful_count = helpful_count + 1 WHERE id = NEW.review_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE reviews SET helpful_count = greatest(helpful_count - 1, 0) WHERE id = OLD.review_id;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER review_votes_count AFTER INSERT OR DELETE ON review_votes
  FOR EACH ROW EXECUTE FUNCTION pp_review_votes_count();

CREATE TABLE events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL,
  title       text NOT NULL,
  description text NOT NULL,
  movie_id    uuid REFERENCES movies (id) ON DELETE SET NULL,
  cinema_id   uuid REFERENCES cinemas (id) ON DELETE SET NULL,
  venue       text NOT NULL,
  host        text NOT NULL,
  starts_at   timestamptz NOT NULL,
  capacity    integer NOT NULL,
  rsvp_count  integer NOT NULL DEFAULT 0,
  badge       text,
  banner_url  text,
  status      text NOT NULL DEFAULT 'scheduled',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT events_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 120),
  CONSTRAINT events_title_len CHECK (char_length(title) BETWEEN 3 AND 160),
  CONSTRAINT events_description_len CHECK (char_length(description) BETWEEN 1 AND 4000),
  CONSTRAINT events_venue_len CHECK (char_length(venue) BETWEEN 1 AND 160),
  CONSTRAINT events_host_len CHECK (char_length(host) BETWEEN 1 AND 120),
  CONSTRAINT events_capacity_range CHECK (capacity BETWEEN 1 AND 10000),
  CONSTRAINT events_rsvp_within_capacity CHECK (rsvp_count BETWEEN 0 AND capacity),
  CONSTRAINT events_badge_len CHECK (badge IS NULL OR char_length(badge) <= 40),
  CONSTRAINT events_banner_https CHECK (banner_url IS NULL OR (banner_url ~ '^https://' AND char_length(banner_url) <= 2048)),
  CONSTRAINT events_status_valid CHECK (status IN ('scheduled', 'cancelled'))
);
CREATE UNIQUE INDEX events_slug_key ON events (slug);
CREATE INDEX events_starts_at_idx ON events (starts_at);
CREATE TRIGGER events_updated_at BEFORE UPDATE ON events FOR EACH ROW EXECUTE FUNCTION pp_set_updated_at();

CREATE TABLE event_rsvps (
  event_id   uuid NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  party_size smallint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id),
  CONSTRAINT event_rsvps_party_size_range CHECK (party_size BETWEEN 1 AND 4)
);
CREATE INDEX event_rsvps_user_idx ON event_rsvps (user_id);

CREATE TABLE watchlist_items (
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  movie_id   uuid NOT NULL REFERENCES movies (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, movie_id)
);
CREATE INDEX watchlist_items_movie_idx ON watchlist_items (movie_id, created_at);

-- ---------------------------------------------------------------------------
-- Audit trail (append-only for the application role; see scripts/migrate.js)
-- ---------------------------------------------------------------------------
CREATE TABLE audit_logs (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  action        text NOT NULL,
  entity_type   text,
  entity_id     text,
  ip            inet,
  user_agent    text,
  metadata      jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_logs_action_len CHECK (char_length(action) BETWEEN 1 AND 80),
  CONSTRAINT audit_logs_user_agent_len CHECK (user_agent IS NULL OR char_length(user_agent) <= 512)
);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_user_id, created_at DESC);
CREATE INDEX audit_logs_action_idx ON audit_logs (action, created_at DESC);
