import importlib.util
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("worker", Path(__file__).parents[1] / "public/marcia-whatsapp-worker.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class BridgeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        module.HOME = Path(self.tmp.name)
        self.phone = "5521999999999"
        self.w = module.Worker({"port": 8080, "evo_key": "test", "token": "test", "phone": self.phone, "bot": "5521999999998"})
        self.sent, self.calls = [], []
        self.w.cloud = lambda data: (self.calls.append(data) or {"status": "ok", "reply": "OK"})
        self.w.send = self.sent.append
    def tearDown(self):
        self.w.db.close()
        self.tmp.cleanup()
    def event(self, id="abcdef1234", jid=None, from_me=False, message=None):
        return {"key": {"id": id, "remoteJid": jid or self.phone+"@s.whatsapp.net", "fromMe": from_me},
                "message": message or {"conversation": "20 escola"}}
    def test_text_duplicate_and_reopen(self):
        self.w.process(self.event())
        self.w.process(self.event())
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.sent, ["OK"])
        self.w.db.close()
        self.w = module.Worker(self.w.cfg)
        self.w.cloud = lambda _: self.fail("duplicate persisted")
        self.w.process(self.event())
    def test_unauthorized_group_self(self):
        for event in (self.event(jid="5511999999999@s.whatsapp.net"), self.event(jid="123@g.us"), self.event(from_me=True)):
            self.w.process(event)
        self.assertEqual(self.calls, [])
    def test_image_audio(self):
        self.w.image = lambda _: "data:image/jpeg;base64,AAAA"
        self.w.audio = lambda _: "paguei vinte reais"
        self.w.process(self.event(id="image123",message={"imageMessage": { "caption": "Pix" }}))
        self.w.process(self.event(id="audio123",message={"audioMessage": {"seconds": 1}}))
        self.assertEqual(self.calls[0]["imageDataUrl"], "data:image/jpeg;base64,AAAA")
        self.assertEqual(self.calls[1]["message"], "paguei vinte reais")
    def test_no_repeat_uncertain_send(self):
        def fail(_): raise module.HTTPError(503)
        self.w.send = fail
        self.w.process(self.event())
        self.w.process(self.event())
        self.assertEqual(len(self.calls), 1)
    def test_only_expected_bot(self):
        self.w.evo = lambda _: [{"name": module.INSTANCE, "ownerJid": self.w.cfg["bot"] + "@s.whatsapp.net"}]
        self.w.verify_bot()
        self.w.evo = lambda _: [{"name": module.INSTANCE, "ownerJid": self.phone+"@s.whatsapp.net"}]
        with self.assertRaises(ValueError): self.w.verify_bot()

if __name__ == "__main__": unittest.main()
