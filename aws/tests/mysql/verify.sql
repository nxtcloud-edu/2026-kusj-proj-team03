-- Run only in a new, isolated test database after loading schema.sql.
INSERT INTO quiz_sessions (sid,state,expires_at) VALUES ('testsid',JSON_OBJECT('classic',JSON_OBJECT('question','준비할 일은?')),NOW(3)+INTERVAL 1 HOUR);
INSERT INTO readings (share_id,session_id,tier,score,topic,card_id,card_name,card_keywords,base_reading) VALUES ('TestLink','testsid',0,0,'classic',0,'바보','출발','기본 해석');
UPDATE readings SET ai_status='pending',ai_type='gemini',request_id='old' WHERE share_id='TestLink';
UPDATE readings SET ai_status='processing' WHERE share_id='TestLink' AND ai_status='pending' AND request_id='old';
UPDATE readings SET ai_status='failed' WHERE share_id='TestLink' AND request_id='old' AND ai_status='processing';
UPDATE readings SET ai_status='pending',ai_type='nova',request_id='new' WHERE share_id='TestLink' AND ai_status NOT IN ('pending','processing');
UPDATE readings SET ai_status='processing' WHERE share_id='TestLink' AND ai_status='pending' AND request_id='new';
UPDATE readings SET ai_note='late',ai_status='completed' WHERE share_id='TestLink' AND request_id='old' AND ai_status='processing';
UPDATE readings SET ai_note='nova',ai_status='completed' WHERE share_id='TestLink' AND request_id='new' AND ai_status='processing';
CREATE TEMPORARY TABLE verify_tarot (ok INT CHECK (ok=1));
INSERT INTO verify_tarot SELECT COUNT(*) FROM readings WHERE share_id='TestLink' AND ai_status='completed' AND ai_note='nova' AND base_reading='기본 해석' AND JSON_UNQUOTE(JSON_EXTRACT((SELECT state FROM quiz_sessions WHERE sid=readings.session_id AND expires_at > NOW(3) AND readings.topic='classic'),'$.classic.question'))='준비할 일은?';
