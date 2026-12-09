import { Modal } from '../common/ui';

/** Embeds only a validated 11-char YouTube id on the privacy-enhanced domain (matches the CSP frame-src). */
export default function TrailerModal({ movie, onClose }) {
  if (!movie?.trailerYoutubeId || !/^[A-Za-z0-9_-]{11}$/.test(movie.trailerYoutubeId)) return null;
  return (
    <Modal title={`${movie.title} · Official trailer`} onClose={onClose} size="lg">
      <div className="video-frame">
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${movie.trailerYoutubeId}?autoplay=1&rel=0`}
          title={`${movie.title} trailer`}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation"
          allowFullScreen
        />
      </div>
    </Modal>
  );
}
