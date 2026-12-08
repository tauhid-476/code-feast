'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'

import { authClient } from '@/lib/auth/client'
import type { UserRole } from '@/lib/auth/roles'
import { Highlight } from '@/components/ui/highlight'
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

const MIN_PASSWORD = 8

const ROLE_OPTIONS = [
  { value: 'participant', label: 'Participant' },
  { value: 'organizer', label: 'Organizer' },
] as const

const ROLE_HINTS: Record<UserRole, string> = {
  participant: 'Join an event with a code and compete.',
  organizer: 'Create events, author problems, and host with your own E2B key.',
}

/**
 * Create an account: role, name, email and a password of at least eight
 * characters. Defaults to Neon Auth email & password plus `/api/auth/role`.
 */
export function SignUpPage({
  onSubmit,
  onOAuth,
  providers = [],
  signInHref = '/sign-in',
  termsHref = '/terms-of-service',
  privacyHref = '/privacy-policy',
}: {
  onSubmit?: (values: { name: string; email: string; password: string; role: UserRole }) => SubmitHandlerResult
  onOAuth?: (provider: OAuthProvider) => void
  providers?: OAuthProvider[]
  signInHref?: string
  termsHref?: string
  privacyHref?: string
}) {
  const router = useRouter()
  const [role, setRole] = React.useState<UserRole>('participant')
  const [name, setName] = React.useState('')
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [errors, setErrors] = React.useState<{ name?: string; email?: string; password?: string }>({})

  const defaultSubmit = React.useCallback(
    async (values: { name: string; email: string; password: string; role: UserRole }): Promise<SubmitResult> => {
      try {
        const result = await authClient.signUp.email({
          email: values.email,
          password: values.password,
          name: values.name || values.email.split('@')[0],
        })
        if (result?.error) {
          return result.error.message ?? 'Could not create account.'
        }

        const roleRes = await fetch('/api/auth/role', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: values.role }),
        })
        if (!roleRes.ok) {
          const payload = (await roleRes.json().catch(() => null)) as { error?: string } | null
          return payload?.error ?? 'Account created, but we could not save your role. Please sign in.'
        }

        router.push('/')
        router.refresh()
      } catch (err: unknown) {
        return err instanceof Error
          ? err.message
          : 'Could not create account. Please try again.'
      }
    },
    [router],
  )

  const activeSubmit = onSubmit ?? defaultSubmit
  const { busy, error, run, fail } = useAuthSubmit(() =>
    activeSubmit({ name: name.trim(), email: email.trim(), password, role }),
  )

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const next = {
      name: name.trim() ? undefined : 'Tell us what to call you.',
      email: isEmail(email) ? undefined : 'Enter an email you can open.',
      password: password.length >= MIN_PASSWORD ? undefined : `Use at least ${MIN_PASSWORD} characters.`,
    }
    setErrors(next)
    if (!next.name && !next.email && !next.password) void run()
  }

  return (
    <AuthShell
      title="Create your account"
      description={
        <>
          Join a community that <Highlight>learns together and finishes</Highlight>.
        </>
      }
      below={
        <>
          Already have an account? <AuthLink href={signInHref}>Sign in</AuthLink>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="space-y-5">
        <OAuthButtons providers={providers} onSelect={oauthHandler(onOAuth, fail)} />
        <Field label="Account role" hint={ROLE_HINTS[role]}>
          <Segmented
            label="Account role"
            options={ROLE_OPTIONS}
            value={role}
            onChange={setRole}
            className="grid w-full grid-cols-2"
          />
        </Field>
        <Field label="Name" error={errors.name}>
          <TextInput autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email" error={errors.email}>
          <TextInput type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </Field>
        <Field label="Password" error={errors.password} hint={`At least ${MIN_PASSWORD} characters.`}>
          <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <FormError message={error} />
        <SubmitButton busy={busy} busyLabel="Creating your account">
          Create account
        </SubmitButton>
        <p className="text-center text-xs leading-relaxed text-muted-foreground">
          By creating an account you agree to the <AuthLink href={termsHref} className="font-normal">terms of service</AuthLink> and the{' '}
          <AuthLink href={privacyHref} className="font-normal">privacy policy</AuthLink>.
        </p>
      </form>
    </AuthShell>
  )
}

export default SignUpPage
