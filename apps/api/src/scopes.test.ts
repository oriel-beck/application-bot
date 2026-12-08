import { describe, expect, it } from 'vitest';
import { ALL_SCOPES, forbiddenScopeChanges, resolveScopes } from './scopes.js';

describe('resolveScopes', () => {
  const grants = [
    { subjectType: 'user' as const, subjectId: '1', scopes: ['usage.view', 'not.a.scope'] },
    { subjectType: 'role' as const, subjectId: 'mods', scopes: ['access.accounts', 'usage.view'] },
    { subjectType: 'user' as const, subjectId: '2', scopes: ['admins.manage'] }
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
  it('only lets admins add or remove scopes they hold', () => {
    const actor = ['admins.manage', 'usage.view'] as const;
    expect(forbiddenScopeChanges([...actor], ['usage.view'], [])).toEqual([]);
    expect(forbiddenScopeChanges([...actor], [], ['usage.view', 'accounts.premium'])).toEqual(['accounts.premium']);
    expect(forbiddenScopeChanges([...actor], ['settings.models'], [])).toEqual(['settings.models']);
    expect(forbiddenScopeChanges([...actor], ['settings.models'], ['settings.models', 'usage.view'])).toEqual([]);
  });
});
