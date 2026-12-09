import { Link } from 'react-router';
import { useDocumentTitle } from '../lib/hooks';
import { FilmIcon } from '../components/common/Icons';
import { EmptyState } from '../components/common/ui';

export default function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <div className="container page">
      <EmptyState icon={FilmIcon} title="This scene was cut" action={<Link className="btn btn-primary" to="/">Back to the lobby</Link>}>
        The page you’re looking for doesn’t exist or has moved.
      </EmptyState>
    </div>
  );
}
