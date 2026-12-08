import { describe, expect, it } from 'vitest';
import { ALL_SCOPES, forbiddenScopeChanges, resolveScopes } from './scopes.js';

describe('resolveScopes', () => {
  const grants = [
    { subjectType: 'user' as const, subjectId: '1', scopes: ['usage.view', 'not.a.scope'] },
    { subjectType: 'role' as const, subjectId: 'mods', scopes: ['access.accounts', 'usage.view'] },
    { subjectType: 'user' as const, subjectId: '2', scopes: ['admins.grant'] }
  ];

  it('combines user and role grants, ignoring unknown scopes', () => {
    expect(resolveScopes('1', ['mods'], grants, '99')).toEqual(['usage.view', 'access.accounts']);
    expect(resolveScopes('3', ['mods'], grants, '99')).toEqual(['usage.view', 'access.accounts']);
    expect(resolveScopes('3', null, grants, '99')).toEqual([]);
  });

  it('gives the owner every scope', () => {
    expect(resolveScopes('99', [], grants, '99')).toEqual(ALL_SCOPES);
    expect(resolveScopes('99', [], grants, undefined)).toEqual([]);
  });
});

describe('forbiddenScopeChanges', () => {
  const granter = ['admins.grant', 'usage.view'] as const;

  it('only lets admins add or remove scopes they hold', () => {
    expect(forbiddenScopeChanges([...granter], ['usage.view'], [], false)).toEqual([]);
    expect(forbiddenScopeChanges([...granter], [], ['usage.view', 'accounts.premium'], false)).toEqual([
      'accounts.premium'
    ]);
    expect(forbiddenScopeChanges([...granter], ['settings.models'], [], false)).toEqual(['settings.models']);
    expect(forbiddenScopeChanges([...granter], ['settings.models'], ['settings.models', 'usage.view'], false)).toEqual(
      []
    );
  });

  it('never lets anyone but the owner grant or revoke admins.grant', () => {
    expect(forbiddenScopeChanges([...granter], [], ['admins.grant'], false)).toEqual(['admins.grant']);
    expect(forbiddenScopeChanges([...granter], ['admins.grant'], [], false)).toEqual(['admins.grant']);
    // Keeping it while changing other scopes is fine.
    expect(forbiddenScopeChanges([...granter], ['admins.grant'], ['admins.grant', 'usage.view'], false)).toEqual([]);
    expect(forbiddenScopeChanges([], [], ['admins.grant', 'settings.models'], true)).toEqual([]);
  });
});
