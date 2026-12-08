'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'

import { authClient } from '@/lib/auth/client'
import type { UserRole } from '@/lib/auth/roles'
import { Segmented } from '@/components/ui/segmented'
import {
  AuthLink,
  AuthShell,
  Field,
  FormError,
  isEmail,
  oauthHandler,
  OAuthButtons,
  PasswordInput,
  SubmitButton,
  TextInput,
  useAuthSubmit,
  type OAuthProvider,
  type SubmitHandlerResult,
  type SubmitResult,
} from '@/components/auth-shell'

const ROLE_OPTIONS = [
  { value: 'participant', label: 'Participant' },
  { value: 'organizer', label: 'Organizer' },
] as const

const ROLE_HINTS: Record<UserRole, string> = {
  participant: 'Join an event with a code and compete.',
  organizer: 'Create events, author problems, and host with your own E2B key.',
}

/**
 * Sign in. Lets the user pick whether they are signing in as a Participant or
 * an Organizer. Defaults to Neon Auth email & password plus `/api/auth/role`.
 */
export function SignInPage({
  onSubmit,
  onOAuth,
  providers = [],
  signUpHref = '/sign-up',
  forgotHref = '/forgot-password',
}: {
  onSubmit?: (values: { email: string; password: string; role: UserRole }) => SubmitHandlerResult
  onOAuth?: (provider: OAuthProvider) => void
  providers?: OAuthProvider[]
  signUpHref?: string
  forgotHref?: string
}) {
  const router = useRouter()
  const [role, setRole] = React.useState<UserRole>('participant')
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [errors, setErrors] = React.useState<{ email?: string; password?: string }>({})

  const defaultSubmit = React.useCallback(
    async (values: { email: string; password: string; role: UserRole }): Promise<SubmitResult> => {
      try {
        const result = await authClient.signIn.email({
          email: values.email,
          password: values.password,
        })
        if (result?.error) {
          return result.error.message ?? 'Invalid email or password.'
        }

        const roleRes = await fetch('/api/auth/role', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: values.role }),
        })
        if (!roleRes.ok) {
          const payload = (await roleRes.json().catch(() => null)) as { error?: string } | null
          return payload?.error ?? 'Could not set your account role. Please try again.'
        }

        router.push('/')
        router.refresh()
      } catch (err: unknown) {
        return err instanceof Error
          ? err.message
          : 'Invalid email or password. If you do not have an account yet, please sign up first.'
      }
    },
    [router],
  )

  const activeSubmit = onSubmit ?? defaultSubmit
  const { busy, error, run, fail } = useAuthSubmit(() =>
    activeSubmit({ email: email.trim(), password, role }),
  )

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const next = {
      email: isEmail(email) ? undefined : 'Enter the email you signed up with.',
      password: password ? undefined : 'Enter your password.',
    }
    setErrors(next)
    if (!next.email && !next.password) void run()
  }

  return (
    <AuthShell
      title="Welcome back"
      description="Sign in to pick up where you left off."
      below={
        <>
          New here? <AuthLink href={signUpHref}>Create an account</AuthLink>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="space-y-5">
        <OAuthButtons providers={providers} onSelect={oauthHandler(onOAuth, fail)} />
        <Field label="Sign in as" hint={ROLE_HINTS[role]}>
          <Segmented
            label="Sign in role"
            options={ROLE_OPTIONS}
            value={role}
            onChange={setRole}
            className="grid w-full grid-cols-2"
          />
        </Field>
        <Field label="Email" error={errors.email}>
          <TextInput type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </Field>
        <Field label="Password" error={errors.password} aside={<AuthLink href={forgotHref} className="font-normal text-muted-foreground">Forgot password?</AuthLink>}>
          <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <FormError message={error} />
        <SubmitButton busy={busy} busyLabel="Signing in">
          Sign in
        </SubmitButton>
      </form>
    </AuthShell>
  )
}

export default SignInPage
