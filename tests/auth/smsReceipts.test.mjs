import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import {
  clickButton, fillInput, fillRegistrationCode, formField, mountPage, openProfileDialog, textContent,
  ForgotPassword, Layout, SignUp, find, legacyPassword, password,
} from '../support/accountPage.mjs'

const phone = '13900000003'
const receipt = { request_id: 'accepted', masked_phone: '139****0003', sign: '验证签名', retry_after: 0 }
const account = { id: 8, username: 'User', telNum: '13800000002', is_admin: false, phone_verified: false }
const paths = [
  { title: '注册', page: SignUp, path: '/signup', send: '/users/register/sms', submit: '注册完成' },
  { title: '找回密码', page: ForgotPassword, path: '/forgot-password', send: '/users/resetPassword/sms', submit: '下一步' },
  { title: '换绑', page: Layout, path: '/', send: '/users/changePhone/sms', submit: '确认更换' },
]

for (const { title, page, path, send, submit } of paths) {
  test(`${title}只接受符合契约的 HTTP 200 短信回执，错误可重发`, async context => {
    const responses = [
      receipt,
      { masked_phone: receipt.masked_phone, sign: receipt.sign, retry_after: 0 },
      { ...receipt, request_id: '' },
      { ...receipt, masked_phone: 139 },
      { ...receipt, sign: false },
      { ...receipt, retry_after: '2' },
      { ...receipt, retry_after: -1 },
      { ...receipt, retry_after: 0.5 },
      { ...receipt, retry_after: Number.MAX_SAFE_INTEGER + 1 },
      { ...receipt, retry_after: 2 },
    ]
    const isChangePhone = page === Layout
    let sends = 0
    const unexpected = []
    const { root } = await mountPage(context, page, path, config => {
      if (isChangePhone && config.url === '/users/info') return account
      if (config.url !== send) {
        unexpected.push(config.url)
        return null
      }
      assert.equal(config.headers.Authorization, isChangePhone ? 'Bearer session-token' : undefined)
      assert.deepEqual(JSON.parse(config.data), { telNum: phone })
      return responses[sends++]
    }, { token: 'session-token', userInfo: account })
    let form = root
    if (isChangePhone) {
      await setImmediate()
      await clickButton(await openProfileDialog(root), '更换手机号')
      form = find(root, node => node.tag === 'el-dialog' && node.title === '更换登录手机号')
      await fillInput(form, formField(form, '新手机号'), phone)
      await fillInput(form, formField(form, '当前密码'), legacyPassword)
    } else {
      await fillInput(form, node => node.placeholder === '请输入手机号', phone)
      if (page === SignUp) {
        await fillInput(form, node => node.placeholder === '请输入用户名', 'Tester')
        await fillInput(form, node => node.placeholder === '请输入密码', password)
        await fillInput(form, node => node.placeholder === '请再次输入密码', password)
      }
    }

    await clickButton(form, '获取验证码')
    assert.match(textContent(form), /验证签名/)
    for (let index = 1; index < responses.length - 1; index++) {
      await clickButton(form, '重新获取')
      assert.equal(sends, index + 1)
      assert.match(textContent(form), /暂时无法确认短信是否已发出。请核对手机号，仍未收到短信时点“重新获取”。/)
      assert.doesNotMatch(textContent(form), /验证签名|秒后重发/)
      await fillRegistrationCode(form, '012345')
      await clickButton(form, submit)
      assert.deepEqual(unexpected, [])
    }
    await clickButton(form, '重新获取')
    assert.match(textContent(form), /验证签名/)
    assert.match(textContent(form), /2 秒后重发/)
    assert.equal(sends, responses.length)
  })
}
