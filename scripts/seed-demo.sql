-- Demo data for verifying the campaigns, numbers, and knowledge surfaces in a browser.
--
-- Idempotent: every insert is keyed on a literal uuid with `on conflict do nothing`,
-- and the contact/call generators delete their own rows first. Safe to re-run.
--
-- Scoped entirely to the Northwind Support workspace so it cannot disturb the other
-- workspaces already in this database.

\set ws '11111111-1111-1111-1111-111111111111'

-- ─────────────────────────────────────────────────────────────── agents

insert into agent (id, workspace_id, name, description, current_version, created_at, updated_at)
values
  ('a0000000-0000-4000-8000-000000000001', :'ws', 'Renewal outreach',
   'Calls customers whose plan is about to lapse and offers to renew.', 3,
   now() - interval '21 days', now() - interval '2 days'),
  ('a0000000-0000-4000-8000-000000000002', :'ws', 'Inbound reception',
   'Answers the main line, routes to a human when asked.', 1,
   now() - interval '14 days', now() - interval '9 days')
on conflict (id) do nothing;

-- The pinned versions. `config` must satisfy `agentConfigSchema`, and `guardrails` is
-- what the calling-window surfaces read.
insert into agent_version (id, agent_id, workspace_id, version, config, system_prompt, created_at)
values
  ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', :'ws', 3,
   jsonb_build_object(
     'transcriber', jsonb_build_object(
       'provider','deepgram','model','nova-3','language','en-IN',
       'languageHints', jsonb_build_array(), 'keywords', jsonb_build_array('renewal','tariff'),
       'endpointingMs',200,'vadThreshold',0.5,'vadPrefixPaddingMs',300,'noiseReduction',false),
     'llm', jsonb_build_object(
       'provider','openai','model','gpt-4.1-mini','maxTokens',250,'temperature',0.2,
       'topP',0.9,'presencePenalty',0,'frequencyPenalty',0),
     'synthesizer', jsonb_build_object(
       'provider','elevenlabs','model','eleven_turbo_v2_5','voiceId','21m00Tcm4TlvDq8ikWAM',
       'voiceName','Rachel','stream',true,'bufferSize',220,'speed',1,'caching',true),
     'conversation', jsonb_build_object(
       'welcomeMessage','Hello, am I speaking with {name}?','welcomeMessageDelayMs',400,
       'discardPreWelcomeUtterance',true,'interruptionWordCount',2,'interruptionBackoffMs',0,
       'incrementalDelayMs',300,'hangupAfterSilenceSec',15,'maxDurationSec',300,
       'allowModelHangup',true,'checkIfUserOnline',true,'userOnlineAfterSec',10,
       'backchanneling',false,'backchannelingStartDelaySec',5,'backchannelingGapSec',5,
       'useFillers',false,'voicemailDetection',true,'voicemailDetectionWindowSec',30,
       'voicemailCheckIntervalSec',7,'voicemailMinWords',7,'dtmfEnabled',false,
       'autoReschedule',false),
     'telephonyProvider','plivo',
     -- The legal constraint the campaign surfaces disclose.
     'guardrails', jsonb_build_object(
       'callStartHour',9,'callEndHour',21,'fallbackTimezone','Asia/Kolkata','enabled',true),
     'primaryLanguage','en-IN',
     'additionalLanguages', jsonb_build_array('hi-IN'),
     'knowledgeBaseIds', jsonb_build_array('d0000000-0000-4000-8000-000000000001'),
     'toolIds', jsonb_build_array()
   ),
   'You are calling on behalf of Northwind about {name}''s plan, which lapses this month. Be brief and never pressure them.',
   now() - interval '2 days'),

  ('a1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', :'ws', 1,
   jsonb_build_object(
     'transcriber', jsonb_build_object(
       'provider','deepgram','model','nova-3','language','en-US',
       'languageHints', jsonb_build_array(), 'keywords', jsonb_build_array(),
       'endpointingMs',200,'vadThreshold',0.5,'vadPrefixPaddingMs',300,'noiseReduction',false),
     'llm', jsonb_build_object(
       'provider','openai','model','gpt-4.1-mini','maxTokens',250,'temperature',0.2,
       'topP',0.9,'presencePenalty',0,'frequencyPenalty',0),
     'synthesizer', jsonb_build_object(
       'provider','elevenlabs','model','eleven_turbo_v2_5','voiceId','21m00Tcm4TlvDq8ikWAM',
       'stream',true,'bufferSize',220,'speed',1,'caching',true),
     'conversation', jsonb_build_object(
       'welcomeMessage','Northwind support, how can I help?','welcomeMessageDelayMs',0,
       'discardPreWelcomeUtterance',false,'interruptionWordCount',2,'interruptionBackoffMs',0,
       'incrementalDelayMs',300,'hangupAfterSilenceSec',15,'maxDurationSec',600,
       'allowModelHangup',true,'checkIfUserOnline',true,'userOnlineAfterSec',10,
       'backchanneling',true,'backchannelingStartDelaySec',5,'backchannelingGapSec',5,
       'useFillers',false,'voicemailDetection',false,'voicemailDetectionWindowSec',30,
       'voicemailCheckIntervalSec',7,'voicemailMinWords',7,'dtmfEnabled',true,
       'autoReschedule',false),
     'telephonyProvider','twilio',
     'guardrails', jsonb_build_object(
       'callStartHour',8,'callEndHour',20,'fallbackTimezone','America/New_York','enabled',true),
     'primaryLanguage','en-US',
     'additionalLanguages', jsonb_build_array(),
     'knowledgeBaseIds', jsonb_build_array(),
     'toolIds', jsonb_build_array()
   ),
   'You answer Northwind''s main line. Offer to transfer to a person whenever asked.',
   now() - interval '9 days')
on conflict (id) do nothing;

-- ──────────────────────────────────────────────────────── phone numbers

insert into phone_number
  (id, workspace_id, e164, provider, provider_number_id, country, label,
   voice_enabled, sms_enabled, inbound_agent_id, acquired_at, created_at, updated_at)
values
  -- Bound to the inbound agent, and provisionable, so Release can offer a carrier call.
  ('b0000000-0000-4000-8000-000000000001', :'ws', '+14155550142', 'twilio', 'PN7a1c9e4b2f',
   'US', 'Main line', true, true, 'a0000000-0000-4000-8000-000000000002',
   now() - interval '60 days', now() - interval '60 days', now() - interval '9 days'),
  -- Outbound only: the campaign dials from this one and no agent answers it.
  ('b0000000-0000-4000-8000-000000000002', :'ws', '+919845012345', 'plivo', 'PLV-33812',
   'IN', 'Bengaluru outbound', true, false, null,
   now() - interval '30 days', now() - interval '30 days', now() - interval '30 days'),
  -- Exotel has no provisioning API and no carrier id: exercises the "configured at the
  -- provider" explanation and the release-without-carrier path.
  ('b0000000-0000-4000-8000-000000000003', :'ws', '+442071838750', 'exotel', null,
   'GB', 'London support', true, false, 'a0000000-0000-4000-8000-000000000002',
   now() - interval '45 days', now() - interval '45 days', now() - interval '12 days')
on conflict (id) do nothing;

-- ───────────────────────────────────────────────────────────── campaigns

insert into campaign
  (id, workspace_id, agent_id, name, status, from_number_ids, concurrency, retry_config,
   scheduled_at, started_at, completed_at, created_by, created_at, updated_at)
values
  ('c0000000-0000-4000-8000-000000000001', :'ws', 'a0000000-0000-4000-8000-000000000001',
   'August renewals — India', 'running',
   jsonb_build_array('b0000000-0000-4000-8000-000000000002'), 8,
   jsonb_build_object('maxRetries',2,'retryOn',jsonb_build_array('no_answer','busy','disconnected'),
                      'intervalsMinutes',jsonb_build_array(45,240)),
   null, now() - interval '90 minutes', null, 'HlOmfyanKzyuyUW5l06fDxNwd5rT4jdc',
   now() - interval '3 hours', now() - interval '2 minutes'),

  ('c0000000-0000-4000-8000-000000000002', :'ws', 'a0000000-0000-4000-8000-000000000001',
   'Q3 win-back (US)', 'paused',
   jsonb_build_array('b0000000-0000-4000-8000-000000000001'), 5,
   jsonb_build_object('maxRetries',2,'retryOn',jsonb_build_array('no_answer','busy','disconnected'),
                      'intervalsMinutes',jsonb_build_array(45,240)),
   null, now() - interval '2 days', null, 'HlOmfyanKzyuyUW5l06fDxNwd5rT4jdc',
   now() - interval '3 days', now() - interval '1 day'),

  ('c0000000-0000-4000-8000-000000000003', :'ws', 'a0000000-0000-4000-8000-000000000001',
   'Diwali greetings', 'draft', jsonb_build_array(), 10, null,
   null, null, null, 'HlOmfyanKzyuyUW5l06fDxNwd5rT4jdc',
   now() - interval '6 hours', now() - interval '6 hours')
on conflict (id) do nothing;

-- Re-runnable: the generators below own every contact and call in these campaigns.
delete from campaign_contact where campaign_id in (
  'c0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000002');
delete from call where batch_id in (
  'c0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000002');

-- ─────────────────────────────────────── the running campaign's 34 contacts
--
-- Spread across every state so the progress bar and the per-contact wait reasons all
-- have something to render: 11 reached, 3 on the phone now, 4 exhausted, 2 skipped,
-- and 14 waiting for three different reasons.

insert into campaign_contact
  (id, campaign_id, to_number, variables, status, attempts, next_attempt_at,
   reference_id, created_at, updated_at)
select
  ('c1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'c0000000-0000-4000-8000-000000000001',
  -- Valid Indian E.164: +91 then 10 digits starting 6-9.
  '+9198' || lpad((45012000 + n * 137)::text, 8, '0'),
  jsonb_strip_nulls(jsonb_build_object(
    'name', (array['Priya Nair','Arjun Mehta','Ananya Rao','Vikram Singh','Meera Iyer',
                   'Rohit Sharma','Kavya Reddy','Aditya Bose','Sneha Kulkarni','Rahul Verma',
                   'Divya Menon','Karthik Nayar','Isha Kapoor','Nikhil Joshi','Riya Das',
                   'Sanjay Pillai'])[1 + (n % 16)],
    'plan', (array['Standard','Pro','Team'])[1 + (n % 3)],
    -- Half carry a zone; two are deliberately in a distant one so the window
    -- explanation has a cross-timezone case to describe.
    'timezone', case
      when n in (7, 19) then 'America/Los_Angeles'
      when n % 2 = 0 then 'Asia/Kolkata'
      else null end
  )),
  case
    when n <= 11 then 'done'
    when n <= 14 then 'dialing'
    when n <= 18 then 'failed'
    when n <= 20 then 'skipped'
    else 'pending'
  end,
  case
    when n <= 11 then 1 + (n % 2)
    when n <= 14 then 1
    when n <= 18 then 3
    when n <= 20 then 0
    -- Of the 14 pending: 5 fresh, 4 mid-retry, 5 deferred to the window.
    when n <= 25 then 0
    when n <= 29 then 1
    else 0
  end,
  case
    when n between 26 and 29 then now() + interval '3 hours' + (n || ' minutes')::interval
    when n >= 30 then date_trunc('day', now()) + interval '1 day 9 hours'
    else null
  end,
  'crm-' || (1000 + n),
  now() - interval '3 hours',
  now() - ((34 - n) || ' minutes')::interval
from generate_series(1, 34) as n;

-- ──────────────────── calls for the running campaign, so cost and connect rate are real

insert into call
  (id, workspace_id, agent_id, agent_version, batch_id, direction, status, hangup_reason,
   telephony_provider, provider_call_id, from_number, to_number,
   duration_sec, ring_duration_sec,
   cost_transcriber_micros, cost_llm_micros, cost_synthesizer_micros,
   cost_telephony_micros, cost_platform_micros,
   variables, turn_count, idempotency_key, started_at, ended_at, created_at, updated_at)
select
  ('c2000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  :'ws', 'a0000000-0000-4000-8000-000000000001', 3,
  'c0000000-0000-4000-8000-000000000001', 'outbound',
  case
    when n <= 8 then 'completed'
    when n <= 11 then 'no_answer'
    when n <= 13 then 'busy'
    when n = 14 then 'failed'
    else 'in_progress'
  end,
  case
    when n <= 8 then 'agent_completed'
    when n <= 13 then null
    when n = 14 then 'provider_failure'
    else null
  end,
  'plivo', 'plv-call-' || lpad(n::text, 6, '0'),
  '+919845012345',
  '+9198' || lpad((45012000 + n * 137)::text, 8, '0'),
  case when n <= 8 then 40 + n * 23 else 0 end,
  case when n <= 8 then 6 + (n % 5) else 18 end,
  case when n <= 8 then 3200 + n * 410 else 0 end,
  case when n <= 8 then 8700 + n * 920 else 0 end,
  case when n <= 8 then 24500 + n * 2100 else 0 end,
  case when n <= 8 then 11000 + n * 640 else 900 end,
  case when n <= 8 then 5000 else 200 end,
  jsonb_build_object('name', 'contact ' || n),
  case when n <= 8 then 6 + (n % 7) else 0 end,
  'campaign-call:c0000000-0000-4000-8000-000000000001:' || n || ':1',
  now() - ((90 - n * 4) || ' minutes')::interval,
  case when n <= 14 then now() - ((85 - n * 4) || ' minutes')::interval else null end,
  now() - ((92 - n * 4) || ' minutes')::interval,
  now() - ((85 - n * 4) || ' minutes')::interval
from generate_series(1, 17) as n;

-- Point each contact at the call it produced. `last_call_id` is what the detail page
-- links through, and both id schemes are derived from the same ordinal `n`, so the
-- join is on that number: contacts 1-14 map to the finished calls, and the three
-- `dialing` contacts (12-14) already fall on the `in_progress` ones (15-17) below.
update campaign_contact
set last_call_id = ('c2000000-0000-4000-8000-' || lpad(ordinal::text, 12, '0'))::uuid
from (
  select id, (substring(reference_id from 5)::int - 1000) as ordinal
  from campaign_contact
  where campaign_id = 'c0000000-0000-4000-8000-000000000001'
) as numbered
where campaign_contact.id = numbered.id
  and numbered.ordinal <= 14;

-- The three `dialing` contacts take the calls still in flight (15, 16, 17), so the page
-- shows a live call rather than a finished one against a contact on the phone.
update campaign_contact
set last_call_id = ('c2000000-0000-4000-8000-' ||
                    lpad((15 + row_number - 1)::text, 12, '0'))::uuid
from (
  select id, row_number() over (order by reference_id) as row_number
  from campaign_contact
  where campaign_id = 'c0000000-0000-4000-8000-000000000001' and status = 'dialing'
) as dialling
where campaign_contact.id = dialling.id;

-- ───────────────────────────────── the paused campaign, for list variety

insert into campaign_contact
  (id, campaign_id, to_number, variables, status, attempts, reference_id, created_at, updated_at)
select
  ('c3000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'c0000000-0000-4000-8000-000000000002',
  '+1415555' || lpad((200 + n)::text, 4, '0'),
  jsonb_build_object('name', (array['Dana Okafor','Sam Levine','Chris Yang','Morgan Reed'])[1 + (n % 4)],
                     'timezone', 'America/New_York'),
  case when n <= 4 then 'done' else 'pending' end,
  case when n <= 4 then 1 else 0 end,
  'wb-' || (2000 + n),
  now() - interval '3 days',
  now() - interval '1 day'
from generate_series(1, 12) as n;

insert into call
  (id, workspace_id, agent_id, agent_version, batch_id, direction, status, hangup_reason,
   telephony_provider, provider_call_id, from_number, to_number, duration_sec,
   cost_transcriber_micros, cost_llm_micros, cost_synthesizer_micros,
   cost_telephony_micros, cost_platform_micros,
   variables, idempotency_key, started_at, ended_at, created_at, updated_at)
select
  ('c4000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  :'ws', 'a0000000-0000-4000-8000-000000000001', 3,
  'c0000000-0000-4000-8000-000000000002', 'outbound',
  case when n <= 3 then 'completed' else 'no_answer' end,
  case when n <= 3 then 'caller_hangup' else null end,
  'twilio', 'tw-call-' || lpad(n::text, 6, '0'),
  '+14155550142', '+1415555' || lpad((200 + n)::text, 4, '0'),
  case when n <= 3 then 60 + n * 30 else 0 end,
  case when n <= 3 then 4100 else 0 end,
  case when n <= 3 then 9800 else 0 end,
  case when n <= 3 then 26000 else 0 end,
  case when n <= 3 then 13000 else 800 end,
  case when n <= 3 then 5000 else 200 end,
  jsonb_build_object('name', 'winback ' || n),
  'campaign-call:c0000000-0000-4000-8000-000000000002:' || n || ':1',
  now() - interval '2 days', now() - interval '2 days' + interval '3 minutes',
  now() - interval '2 days', now() - interval '2 days'
from generate_series(1, 4) as n;

-- ─────────────────────────────────────────────────────── knowledge bases

insert into knowledge_base
  (id, workspace_id, name, description, status, error_message,
   chunk_size, chunk_overlap, embedding_model, embedding_dimensions, top_k,
   created_at, updated_at)
values
  ('d0000000-0000-4000-8000-000000000001', :'ws', 'Renewal playbook',
   'Tariffs, discounts, and the refund window for renewals.', 'ready', null,
   512, 128, 'text-embedding-3-small', 1536, 5,
   now() - interval '20 days', now() - interval '4 days'),
  -- A base whose PDF was refused. `failed` sources do not block readiness, which is
  -- exactly the gap the detail page has to surface.
  ('d0000000-0000-4000-8000-000000000002', :'ws', 'Support macros',
   'Canned answers the reception agent can read from.', 'failed',
   'This file type cannot be read yet. Upload the content as plain text, Markdown, HTML, or CSV.',
   512, 128, 'text-embedding-3-small', 1536, 5,
   now() - interval '11 days', now() - interval '3 days')
on conflict (id) do nothing;

insert into knowledge_source
  (id, knowledge_base_id, kind, origin, storage_key, mime_type, byte_size,
   status, error_message, chunk_count, created_at, updated_at)
values
  ('d1000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
   'url', 'https://northwind.example.com/pricing', null, 'text/html', 48210,
   'ready', null, 42, now() - interval '20 days', now() - interval '4 days'),
  ('d1000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001',
   'url', 'https://northwind.example.com/refund-policy', null, 'text/html', 19480,
   'ready', null, 17, now() - interval '20 days', now() - interval '4 days'),
  ('d1000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001',
   'file', 'tariff-2026.csv', 'kb/renewal/tariff-2026.csv', 'text/csv', 7320,
   'ready', null, 9, now() - interval '18 days', now() - interval '4 days'),

  -- The refusal, verbatim from `extract.ts`.
  ('d1000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000002',
   'file', 'handbook-2026.pdf', 'kb/macros/handbook-2026.pdf', 'application/pdf', 2418533,
   'failed',
   'This file type cannot be read yet. Upload the content as plain text, Markdown, HTML, or CSV.',
   0, now() - interval '11 days', now() - interval '3 days'),
  -- Queued and never picked up, which is the honest state of a source added through the
  -- dashboard: nothing in the web app can enqueue the ingest job.
  ('d1000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000002',
   'url', 'https://northwind.example.com/macros', null, null, null,
   'pending', null, 0, now() - interval '2 days', now() - interval '2 days')
on conflict (id) do nothing;
