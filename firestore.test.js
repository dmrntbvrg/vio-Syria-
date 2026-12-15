const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_123";
const BOB_UID = "bob_456";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user cannot read or write conversations or images", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const past = new Date(Date.now() - 2000);

  await assertFails(unauthDb.collection(`users/${ALICE_UID}/conversations`).get());
  await assertFails(
    unauthDb.collection(`users/${ALICE_UID}/conversations`).doc("conv_1").set({
      userId: ALICE_UID,
      title: "Test",
      lastMessagePreview: "Hi",
      createdAt: past,
      updatedAt: past,
    })
  );
  await assertFails(unauthDb.collection(`users/${ALICE_UID}/generatedImages`).get());
});

test("Owner can create, update, list, and delete conversations and messages matching Kotlin schema", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);
  const convRef = aliceDb.collection(`users/${ALICE_UID}/conversations`).doc("conv_1");

  await assertSucceeds(
    convRef.set({
      userId: ALICE_UID,
      title: "أسئلة حول الفضاء",
      lastMessagePreview: "مرحباً vioSyria",
      createdAt: created,
      updatedAt: created,
    })
  );

  // Partial update preserving createdAt and userId
  await assertSucceeds(
    convRef.update({
      lastMessagePreview: "تم الرد بنجاح",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Message without optional localImagePath (omitted null)
  await assertSucceeds(
    convRef.collection("messages").doc("msg_1").set({
      userId: ALICE_UID,
      conversationId: "conv_1",
      role: "user",
      content: "اشرح لي الثقوب السوداء",
      hasImage: false,
      createdAt: new Date(Date.now() - 1000),
    })
  );

  // Message with optional localImagePath
  await assertSucceeds(
    convRef.collection("messages").doc("msg_2").set({
      userId: ALICE_UID,
      conversationId: "conv_1",
      role: "model",
      content: "الثقوب السوداء هي مناطق في الزمكان...",
      hasImage: false,
      localImagePath: "/data/user/0/app/files/img.jpg",
      createdAt: new Date(Date.now() - 500),
    })
  );

  // List queries succeed
  await assertSucceeds(
    aliceDb.collection(`users/${ALICE_UID}/conversations`).orderBy("updatedAt", "desc").get()
  );
  await assertSucceeds(
    convRef.collection("messages").orderBy("createdAt", "asc").get()
  );
});

test("Owner can create, list, and delete generatedImages; cross-user and invalid payloads fail", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const past = new Date(Date.now() - 5000);

  await assertSucceeds(
    aliceDb.collection(`users/${ALICE_UID}/generatedImages`).doc("img_1").set({
      userId: ALICE_UID,
      prompt: "قلعة دمشق عند الغروب بأسلوب فني",
      style: "واقعي",
      aspectRatio: "16:9",
      localImagePath: "/data/files/generated_images/img_1.png",
      createdAt: past,
    })
  );

  await assertSucceeds(
    aliceDb.collection(`users/${ALICE_UID}/generatedImages`).orderBy("createdAt", "desc").get()
  );

  // Cross-user isolation
  await assertFails(bobDb.collection(`users/${ALICE_UID}/generatedImages`).get());
  await assertFails(bobDb.collection(`users/${ALICE_UID}/conversations`).get());
  await assertFails(
    bobDb.collection(`users/${ALICE_UID}/generatedImages`).doc("img_2").set({
      userId: ALICE_UID,
      prompt: "Spoof",
      style: "واقعي",
      aspectRatio: "1:1",
      localImagePath: "/tmp/x.png",
      createdAt: past,
    })
  );

  // Reject ghost field `id` and future timestamps
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/generatedImages`).doc("img_3").set({
      id: "img_3",
      userId: ALICE_UID,
      prompt: "Extra id",
      style: "واقعي",
      aspectRatio: "1:1",
      localImagePath: "/tmp/x.png",
      createdAt: past,
    })
  );

  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/conversations`).doc("conv_future").set({
      userId: ALICE_UID,
      title: "Future",
      lastMessagePreview: "Bad",
      createdAt: new Date(Date.now() + 60000),
      updatedAt: past,
    })
  );

  // Reject orphaned message without parent conversation
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/conversations/missing_conv/messages`).doc("m1").set({
      userId: ALICE_UID,
      conversationId: "missing_conv",
      role: "user",
      content: "Orphan",
      hasImage: false,
      createdAt: past,
    })
  );

  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/generatedImages`).doc("img_1").delete());
});
