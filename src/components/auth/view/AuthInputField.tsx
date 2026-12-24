type AuthInputFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (nextValue: string) => void;
  isDisabled: boolean;
  type?: 'text' | 'password' | 'email';
  name?: string;
  autoComplete?: string;
  autoFocus?: boolean;
};

export default function AuthInputField({ id, label, value, onChange, isDisabled, type = 'text', name, autoComplete, autoFocus }: AuthInputFieldProps) {
  return (
    <label className="bb-form__f" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id}
        className="bb-inp"
        type={type}
        name={name ?? id}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={isDisabled}
      />
    </label>
  );
}
