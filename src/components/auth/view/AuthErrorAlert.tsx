import { loginError } from '../../../prihlaseni';

export default function AuthErrorAlert({ errorMessage }: { errorMessage: string }) {
  if (!errorMessage) return null;
  return <p className="bb-sg__err" role="alert">{loginError(errorMessage)}</p>;
}
