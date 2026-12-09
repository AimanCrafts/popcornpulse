// Row → API shape mappers. Keeping these in one place guarantees that internal
// columns (hashes, lockout counters, etc.) are never serialised by accident.

export const toMovie = (r) => ({
  id: r.id,
  slug: r.slug,
  title: r.title,
  tagline: r.tagline,
  synopsis: r.synopsis,
  posterUrl: r.poster_url,
  backdropUrl: r.backdrop_url,
  trailerYoutubeId: r.trailer_youtube_id,
  runtimeMinutes: r.runtime_minutes,
  releaseDate: r.release_date,
  ageRating: r.age_rating,
  director: r.director,
  cast: r.cast_members,
  genres: r.genres,
  status: r.status,
  isFeatured: r.is_featured,
  criticScore: r.critic_score,
  audienceScore: r.audience_score ?? null,
  reviewCount: r.review_count ?? 0,
  formats: r.formats ?? [],
  nextShowtimeAt: r.next_showtime_at ?? null,
  ...(r.inWatchlist !== undefined ? { inWatchlist: r.inWatchlist } : {}),
});

export const toCinema = (r) => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  addressLine: r.address_line,
  city: r.city,
  timezone: r.timezone,
  phone: r.phone,
  isActive: r.is_active,
});

export const toShowtime = (r) => ({
  id: r.id,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  language: r.language,
  subtitles: r.subtitles,
  status: r.status,
  format: r.format,
  prices: {
    standard: r.price_standard_cents,
    premium: r.price_premium_cents,
    vip: r.price_vip_cents,
    accessible: r.price_standard_cents,
  },
  seatsTotal: r.seats_total ?? null,
  seatsAvailable: r.seats_available ?? null,
  auditorium: { id: r.auditorium_id, name: r.auditorium_name, format: r.format },
  cinema: {
    id: r.cinema_id,
    slug: r.cinema_slug,
    name: r.cinema_name,
    addressLine: r.cinema_address,
    city: r.cinema_city,
    timezone: r.cinema_timezone,
  },
  movie: r.movie_id
    ? {
        id: r.movie_id,
        slug: r.movie_slug,
        title: r.movie_title,
        posterUrl: r.movie_poster_url,
        runtimeMinutes: r.movie_runtime,
        ageRating: r.movie_age_rating,
        genres: r.movie_genres,
      }
    : undefined,
});

export const toConcession = (r) => ({
  id: r.id,
  name: r.name,
  description: r.description,
  category: r.category,
  priceCents: r.price_cents,
  calories: r.calories,
  dietary: r.dietary,
  badge: r.badge,
  imageUrl: r.image_url,
  isAvailable: r.is_available,
  sortOrder: r.sort_order,
});

export const toReview = (r, viewerId = null) => ({
  id: r.id,
  movie: { id: r.movie_id, slug: r.movie_slug, title: r.movie_title },
  author: { name: r.author_name, isYou: viewerId ? r.user_id === viewerId : false },
  ratings: {
    story: r.rating_story,
    visuals: r.rating_visuals,
    sound: r.rating_sound,
    entertainment: r.rating_entertainment,
  },
  pulseScore: r.pulse_score,
  headline: r.headline,
  body: r.body,
  containsSpoilers: r.contains_spoilers,
  tags: r.tags,
  verifiedViewer: r.verified_viewer,
  helpfulCount: r.helpful_count,
  votedHelpful: Boolean(r.voted_helpful),
  status: r.status,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const toEvent = (r) => ({
  id: r.id,
  slug: r.slug,
  title: r.title,
  description: r.description,
  venue: r.venue,
  host: r.host,
  startsAt: r.starts_at,
  capacity: r.capacity,
  rsvpCount: r.rsvp_count,
  spotsLeft: Math.max(0, r.capacity - r.rsvp_count),
  badge: r.badge,
  bannerUrl: r.banner_url,
  status: r.status,
  movie: r.movie_id ? { id: r.movie_id, slug: r.movie_slug, title: r.movie_title } : null,
  cinema: r.cinema_id ? { id: r.cinema_id, name: r.cinema_name, timezone: r.cinema_timezone } : null,
  myRsvp: r.my_party_size ? { partySize: r.my_party_size } : null,
});

// Standard SELECT fragment for showtimes joined with venue information.
export const SHOWTIME_SELECT = `
  st.id, st.starts_at, st.ends_at, st.language, st.subtitles, st.status,
  st.price_standard_cents, st.price_premium_cents, st.price_vip_cents,
  a.id AS auditorium_id, a.name AS auditorium_name, a.format,
  c.id AS cinema_id, c.slug AS cinema_slug, c.name AS cinema_name, c.address_line AS cinema_address,
  c.city AS cinema_city, c.timezone AS cinema_timezone,
  m.id AS movie_id, m.slug AS movie_slug, m.title AS movie_title, m.poster_url AS movie_poster_url,
  m.runtime_minutes AS movie_runtime, m.age_rating AS movie_age_rating, m.genres AS movie_genres`;

export const SHOWTIME_FROM = `
  FROM showtimes st
  JOIN auditoriums a ON a.id = st.auditorium_id
  JOIN cinemas c ON c.id = a.cinema_id
  JOIN movies m ON m.id = st.movie_id`;

// Seats currently claimed (confirmed, or held and not yet expired).
export const ACTIVE_CLAIMS_SQL = `
  SELECT bs.showtime_id, bs.seat_id, b.user_id, b.status, b.id AS booking_id
    FROM booking_seats bs
    JOIN bookings b ON b.id = bs.booking_id
   WHERE bs.is_active
     AND (b.status = 'confirmed' OR (b.status = 'held' AND b.hold_expires_at > now()))`;

export const SEAT_COUNTS_LATERAL = `
  LEFT JOIN LATERAL (
    SELECT
      (SELECT count(*) FROM seats s WHERE s.auditorium_id = st.auditorium_id AND s.is_active) AS seats_total,
      (SELECT count(*) FROM booking_seats bs JOIN bookings b ON b.id = bs.booking_id
        WHERE bs.showtime_id = st.id AND bs.is_active
          AND (b.status = 'confirmed' OR (b.status = 'held' AND b.hold_expires_at > now()))) AS seats_claimed
  ) sc ON true`;
