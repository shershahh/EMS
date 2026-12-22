-- Down for 0018: remove exactly the row the up migration inserted.
DELETE FROM ref.upload_purposes WHERE code = 'org.entity_document';
