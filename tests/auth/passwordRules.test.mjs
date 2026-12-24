import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { createJiti } from 'jiti'

const require = createRequire(import.meta.url)
const Schema = require('async-validator').default
const { loginPasswordRules, oldPasswordRules, newPasswordRules } = await createJiti(import.meta.url).import('../../src/utils/auth/passwordRules.ts')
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
  await assert.doesNotReject(existing.validate({ password: 'a'.repeat(6) }))
  await assert.doesNotReject(existing.validate({ password: '🌏'.repeat(20) }))
})

test('login rejects empty and oversized passwords', async () => {
  for (const password of ['', 'a'.repeat(5), 'a'.repeat(21)]) {
    await assert.rejects(existing.validate({ password }))
  }
})

test('original-password validation checks length without reapplying new-password complexity', async () => {
  for (const password of ['abcdef', 'a'.repeat(20)]) {
    await assert.doesNotReject(old.validate({ password }))
  }
  for (const password of ['', 'a'.repeat(5), 'a'.repeat(21)]) {
    await assert.rejects(old.validate({ password }))
  }
})

test('registration and password changes accept special characters with letters and digits', async () => {
  for (const password of ['abcde1', 'ABCDE1', 'Example!123', 'Ab1\n!xy', 'Ab1' + '!'.repeat(17)]) {
    await assert.doesNotReject(fresh.validate({ password }))
  }
})

test('new passwords require six to 20 characters including an English letter and a decimal digit from 0 to 9', async () => {
  for (const password of ['', 'Ab1!x', 'abcdef!', '123456!', 'abcde١', 'Ab1' + '!'.repeat(18)]) {
    await assert.rejects(fresh.validate({ password }))
  }
})
