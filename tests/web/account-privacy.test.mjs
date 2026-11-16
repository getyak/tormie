import {test} from 'node:test';
import assert from 'node:assert/strict';
import {privacyMarkup,validatePrivacy,accountDeletionMarkup} from '../../apps/web/account-privacy.mjs';
test('privacy UI distinguishes provider text/images from audio and keeps permission changes explicit',()=>{
 const value={user_id:'synthetic-owner',ai_processing:false,voice_transcription:false,disclosure:{version:'v1',ai:{provider:'DeepSeek <safe>',description:'Selected text and images'},voice:{provider:'Doubao',description:'Selected audio'},terms:'Provider terms apply'}};
 assert.equal(validatePrivacy(value,'synthetic-owner'),value);assert.throws(()=>validatePrivacy(value,'other-owner'));
 const html=privacyMarkup({data:value});assert.match(html,/DeepSeek &lt;safe&gt;/);assert.match(html,/Selected text and images/);assert.match(html,/Selected audio/);assert.match(html,/Save permissions/);assert.doesNotMatch(html,/Type DELETE/);assert.match(accountDeletionMarkup(),/Type DELETE to confirm/);assert.match(accountDeletionMarkup(),/data-account-delete-submit disabled/);assert.doesNotMatch(html,/ checked/);
});
