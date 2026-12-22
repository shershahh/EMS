import { describe, expect, it } from 'vitest';

import {
  PushEndpointError,
  isBlockedAddress,
  parsePushEndpoint,
} from '../infrastructure/web-push-egress.js';

describe('isBlockedAddress', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '10.255.255.255',
    '127.0.0.1',
    '127.1.2.3',
    '169.254.169.254',
    '169.254.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '192.0.0.1',
    '100.64.0.1',
    '100.127.255.255',
    '198.18.0.1',
    '198.19.255.255',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'febf::1',
    'ff02::1',
    '2001:db8::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    'fe80::1%eth0',
    'not-an-ip',
    '',
  ])('blocks %s', (a) => {
    expect(isBlockedAddress(a)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '172.15.255.255',
    '172.32.0.1',
    '100.63.255.255',
    '100.128.0.1',
    '198.17.0.1',
    '198.20.0.1',
    '142.250.80.46',
    '2606:4700:4700::1111',
    '2a00:1450:4001::200e',
    '::ffff:8.8.8.8',
  ])('allows public %s', (a) => {
    expect(isBlockedAddress(a)).toBe(false);
  });
});

describe('parsePushEndpoint', () => {
  it('accepts a public https endpoint and returns the URL', () => {
    const u = parsePushEndpoint('https://fcm.googleapis.com/fcm/send/abc');
    expect(u.hostname).toBe('fcm.googleapis.com');
    expect(parsePushEndpoint('https://8.8.8.8/x').hostname).toBe('8.8.8.8');
    expect(parsePushEndpoint('https://[2606:4700:4700::1111]/x').protocol).toBe('https:');
  });

  it.each([
    ['http scheme', 'http://push.example.com/x'],
    ['other scheme', 'ftp://push.example.com/x'],
    ['not a url', 'push.example.com/x'],
    ['empty', ''],
    ['user credentials', 'https://user@push.example.com/x'],
    ['user+password', 'https://user:pw@push.example.com/x'],
    ['localhost', 'https://localhost/x'],
    ['LOCALHOST upper', 'https://LOCALHOST/x'],
    ['subdomain of localhost', 'https://api.localhost/x'],
    ['loopback v4', 'https://127.0.0.1/x'],
    ['RFC1918 10/8', 'https://10.1.2.3/x'],
    ['RFC1918 172.16/12', 'https://172.20.0.1/x'],
    ['RFC1918 192.168/16', 'https://192.168.0.10/x'],
    ['metadata', 'https://169.254.169.254/latest/meta-data'],
    ['CGNAT', 'https://100.64.0.1/x'],
    ['loopback v6', 'https://[::1]/x'],
    ['ULA', 'https://[fc00::1]/x'],
    ['link-local v6', 'https://[fe80::1]/x'],
    ['IPv4-mapped loopback', 'https://[::ffff:127.0.0.1]/x'],
    ['IPv4-mapped metadata', 'https://[::ffff:169.254.169.254]/x'],
    ['decimal-encoded loopback', 'https://2130706433/x'],
    ['hex-encoded loopback', 'https://0x7f.1/x'],
  ])('refuses %s', (_n, ep) => {
    expect(() => parsePushEndpoint(ep)).toThrowError(PushEndpointError);
  });
});
