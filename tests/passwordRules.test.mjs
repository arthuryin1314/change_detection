import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { createJiti } from 'jiti'

const require = createRequire(import.meta.url)
const Schema = require('async-validator').default
const { loginPasswordRules, oldPasswordRules, newPasswordRules } = await createJiti(import.meta.url).import('../src/utils/passwordRules.ts')
const existing = new Schema({ password: loginPasswordRules })
const old = new Schema({ password: oldPasswordRules })
const fresh = new Schema({ password: newPasswordRules })

test('login and original-password validation accept punctuation without changing the password', async () => {
  for (const password of ['Example!123', 'Example_123', ' Example!123 ', 'Ab1\n!xy']) {
    const input = { password }
    await assert.doesNotReject(existing.validate(input))
    await assert.doesNotReject(old.validate(input))
    assert.equal(input.password, password)
  }
})

test('login leaves existing-password complexity to the backend', async () => {
  await assert.doesNotReject(existing.validate({ password: 'a' }))
  await assert.doesNotReject(existing.validate({ password: 'a'.repeat(128) }))
})

test('login rejects empty and oversized passwords', async () => {
  for (const password of ['', 'a'.repeat(129)]) {
    await assert.rejects(existing.validate({ password }))
  }
})

test('original-password validation checks length without reapplying new-password complexity', async () => {
  await assert.doesNotReject(old.validate({ password: 'abcdef' }))
  for (const password of ['', 'abcde', 'a'.repeat(129)]) {
    await assert.rejects(old.validate({ password }))
  }
})

test('registration and password changes accept special characters with letters and digits', async () => {
  for (const password of ['Example!123', 'Example_123', 'Ab1\n!xy', 'Ab1' + '!'.repeat(125)]) {
    await assert.doesNotReject(fresh.validate({ password }))
  }
})

test('new passwords still require six to 128 characters, a Latin letter and a digit', async () => {
  for (const password of ['', 'Ab1!x', 'abcdef!', '123456!', '!!!!!!', 'Ab1' + '!'.repeat(126)]) {
    await assert.rejects(fresh.validate({ password }))
  }
})
