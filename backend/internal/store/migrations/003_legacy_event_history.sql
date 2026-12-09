INSERT INTO match_events(match_id,version,sequence,event_json)
SELECT id, COALESCE((state_json::jsonb->>'version')::integer,1), counter-1,event
FROM matches CROSS JOIN LATERAL jsonb_array_elements(COALESCE(state_json::jsonb->'events','[]'::jsonb)) WITH ORDINALITY AS e(event,counter)
WHERE NOT EXISTS(SELECT 1 FROM match_events j WHERE j.match_id=matches.id)
ON CONFLICT DO NOTHING;
