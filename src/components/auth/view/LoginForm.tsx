import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import AuthErrorAlert from './AuthErrorAlert';
import AuthInputField from './AuthInputField';
import AuthScreenLayout from './AuthScreenLayout';
import BusyLabel from '../../beyond/motion/BusyLabel';

type LoginFormState = {
  username: string;
  password: string;
};

const initialState: LoginFormState = {
  username: '',
  password: '',
};

/**
 * Login form component.
 * Handles credential input with browser autofill support (`autocomplete`
 * attributes) so that password managers can offer to fill saved credentials.
 */
export default function LoginForm() {
  const { login } = useAuth();

  const [formState, setFormState] = useState<LoginFormState>(initialState);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const updateField = useCallback((field: keyof LoginFormState, value: string) => {
    setFormState((previous) => ({ ...previous, [field]: value }));
  }, []);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setErrorMessage('');

      // Keep form validation local so each auth screen owns its own UI feedback.
      if (!formState.username.trim() || !formState.password) {
        setErrorMessage('Vyplň jméno i heslo');
        return;
      }

      setIsSubmitting(true);
      const result = await login(formState.username.trim(), formState.password);
      if (!result.success) {
        setErrorMessage(result.error);
      }
      setIsSubmitting(false);
    },
    [formState.password, formState.username, login],
  );

  return (
    <AuthScreenLayout title="Beyond Brain">
      <form onSubmit={handleSubmit} className="bb-form" noValidate>
        <AuthInputField
          id="username"
          label="Uživatel"
          value={formState.username}
          onChange={(value) => updateField('username', value)}
          isDisabled={isSubmitting}
          autoComplete="username"
          autoFocus
        />

        <AuthInputField
          id="password"
          label="Heslo"
          value={formState.password}
          onChange={(value) => updateField('password', value)}
          isDisabled={isSubmitting}
          type="password"
          autoComplete="current-password"
        />

        <AuthErrorAlert errorMessage={errorMessage} />

        <button type="submit" disabled={isSubmitting} className="bb-pill bb-pill--primary bb-auth__go">
          <BusyLabel busy={isSubmitting} during="Přihlašuju" failed={Boolean(errorMessage)}>Přihlásit se</BusyLabel>
        </button>
      </form>
    </AuthScreenLayout>
  );
}
