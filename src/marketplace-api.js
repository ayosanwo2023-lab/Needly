import { supabase } from './supabase';

function unwrap(result) {
  if (result.error) throw result.error;
  return result.data;
}

async function signedPhotoUrls(rows = []) {
  return Promise.all(
    rows.map(async (row) => {
      const { data, error } = await supabase.storage
        .from('listing-photos')
        .createSignedUrl(row.storage_path, 60 * 60);
      if (error) throw error;
      return data.signedUrl;
    }),
  );
}

function mapWant(row) {
  return {
    ...row,
    budget: row.max_price ?? null,
    owner: row.owner_name,
    owner_id: row.user_id,
  };
}

export async function fetchMarketplace(userId) {
  const [listingResult, wantResult, savedResult, conversationResult] =
    await Promise.all([
      supabase
        .from('listings')
        .select('*, listing_photos(storage_path)')
        .eq('status', 'active')
        .order('created_at', { ascending: false }),
      supabase
        .from('wanted_items')
        .select('*')
        .eq('status', 'active')
        .order('created_at', { ascending: false }),
      supabase.from('saved_items').select('listing_id').eq('user_id', userId),
      supabase
        .from('conversations')
        .select('*')
        .or(`buyer_id.eq.${userId},seller_id.eq.${userId}`)
        .order('created_at', { ascending: false }),
    ]);

  const listingRows = unwrap(listingResult) || [];
  const wantRows = unwrap(wantResult) || [];
  const savedRows = unwrap(savedResult) || [];
  const conversationRows = unwrap(conversationResult) || [];

  const items = await Promise.all(
    listingRows.map(async (row) => ({
      ...row,
      owner: row.owner_name,
      photos: await signedPhotoUrls(row.listing_photos || []),
    })),
  );

  let chats = [];
  if (conversationRows.length) {
    const messageResult = await supabase
      .from('messages')
      .select('*')
      .in(
        'conversation_id',
        conversationRows.map((row) => row.id),
      )
      .order('created_at', { ascending: true });
    const messageRows = unwrap(messageResult) || [];
    chats = conversationRows.map((row) => ({
      id: row.id,
      role: row.buyer_id === userId ? 'buyer' : 'seller',
      createdAt: Date.parse(row.created_at) || 0,
      withId: row.buyer_id === userId ? row.seller_id : row.buyer_id,
      with: row.buyer_id === userId ? row.seller_name : row.buyer_name,
      messages: messageRows
        .filter((message) => message.conversation_id === row.id)
        .map((message) => ({
          id: message.id,
          from: message.sender_id === userId ? 'me' : 'them',
          text: message.body,
          at: Date.parse(message.created_at) || 0,
          ref: message.ref_kind
            ? { kind: message.ref_kind, id: message.ref_id, title: message.ref_title }
            : null,
        })),
    }));
    // most recently active conversation first
    const lastActivity = (chat) =>
      chat.messages.length ? chat.messages[chat.messages.length - 1].at : chat.createdAt;
    chats.sort((a, b) => lastActivity(b) - lastActivity(a));
  }

  return {
    items,
    wants: wantRows.map(mapWant),
    saved: savedRows.map((row) => row.listing_id),
    chats,
  };
}

function blobFromDataUrl(dataUrl) {
  const [metadata, encoded] = dataUrl.split(',');
  const mimeType = metadata.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return { blob: new Blob([bytes], { type: mimeType }), mimeType };
}

export async function createListing(data, user) {
  const listing = unwrap(
    await supabase
      .from('listings')
      .insert({
        owner_id: user.id,
        owner_name: user.name,
        title: data.title,
        description: data.description,
        mode: data.mode,
        category: data.category,
        price: data.price,
        original_price: data.original_price,
        university: user.university,
        want: data.want,
        status: 'active',
      })
      .select('*')
      .single(),
  );

  const paths = [];
  try {
    for (const [index, dataUrl] of data.photos.entries()) {
      const { blob, mimeType } = blobFromDataUrl(dataUrl);
      const extension = mimeType.split('/')[1] === 'jpeg' ? 'jpg' : mimeType.split('/')[1];
      const path = `${user.id}/${listing.id}/${crypto.randomUUID()}-${index}.${extension}`;
      unwrap(
        await supabase.storage.from('listing-photos').upload(path, blob, {
          contentType: mimeType,
          upsert: false,
        }),
      );
      paths.push(path);
    }

    unwrap(
      await supabase.from('listing_photos').insert(
        paths.map((storage_path) => ({ listing_id: listing.id, storage_path })),
      ),
    );
  } catch (error) {
    if (paths.length) await supabase.storage.from('listing-photos').remove(paths);
    await supabase.from('listings').delete().eq('id', listing.id);
    throw error;
  }

  return {
    ...listing,
    owner: user.name,
    photos: await signedPhotoUrls(paths.map((storage_path) => ({ storage_path }))),
  };
}

export async function createWant(data, user) {
  const row = unwrap(
    await supabase
      .from('wanted_items')
      .insert({
        user_id: user.id,
        owner_name: user.name,
        title: data.title,
        max_price: data.budget ?? null,
        university: user.university,
        status: 'active',
      })
      .select('*')
      .single(),
  );
  return mapWant(row);
}

export async function deleteListing(listingId, userId) {
  const photos = await supabase
    .from('listing_photos')
    .select('storage_path')
    .eq('listing_id', listingId);
  if (photos.error) throw photos.error;

  const paths = (photos.data || []).map((row) => row.storage_path);
  if (paths.length) {
    const removed = await supabase.storage.from('listing-photos').remove(paths);
    if (removed.error) throw removed.error;
  }

  const deleted = await supabase
    .from('listings')
    .delete()
    .eq('id', listingId)
    .eq('owner_id', userId);
  if (deleted.error) throw deleted.error;
}

export async function deleteWant(wantId, userId) {
  const deleted = await supabase
    .from('wanted_items')
    .delete()
    .eq('id', wantId)
    .eq('user_id', userId);
  if (deleted.error) throw deleted.error;
}

export async function deleteMyAccount() {
  const { error } = await supabase.rpc('delete_my_account');
  if (error) throw error;
  await supabase.auth.signOut();
}

export async function toggleSavedListing(listingId, userId, currentlySaved) {
  if (currentlySaved) {
    unwrap(
      await supabase
        .from('saved_items')
        .delete()
        .eq('user_id', userId)
        .eq('listing_id', listingId),
    );
  } else {
    unwrap(
      await supabase
        .from('saved_items')
        .insert({ user_id: userId, listing_id: listingId }),
    );
  }
}

export async function submitReport(listingId, reason, userId) {
  unwrap(
    await supabase
      .from('reports')
      .insert({ reporter_id: userId, listing_id: listingId, reason }),
  );
}

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';

// One chat per pair of students: find it (either direction) or create it.
async function getOrCreateConversation(user, otherId, otherName) {
  const find = async () => {
    const { data, error } = await supabase
      .from('conversations')
      .select('*')
      .or(
        `and(buyer_id.eq.${user.id},seller_id.eq.${otherId}),and(buyer_id.eq.${otherId},seller_id.eq.${user.id})`,
      )
      .limit(1);
    if (error) throw error;
    return data?.[0] || null;
  };
  const found = await find();
  if (found) return found;
  const { data, error } = await supabase
    .from('conversations')
    .insert({
      buyer_id: user.id,
      seller_id: otherId,
      buyer_name: user.name,
      seller_name: otherName,
    })
    .select('*')
    .single();
  if (!error) return data;
  // two taps at once: the other insert won, so use that chat
  const again = await find();
  if (again) return again;
  throw error;
}

// Sends the automatic opening message (with its quoted card) once per item/want.
async function introduce(conversation, user, kind, ref, body) {
  const existing = await supabase
    .from('messages')
    .select('id')
    .eq('conversation_id', conversation.id)
    .eq('sender_id', user.id)
    .eq('ref_kind', kind)
    .eq('ref_id', ref.id)
    .limit(1);
  if (existing.error) throw existing.error;
  if (!existing.data?.length) {
    await sendChatMessage(conversation.id, body, user.id, { kind, id: ref.id, title: ref.title });
  }
}

export async function startListingConversation(item, user) {
  const conversation = await getOrCreateConversation(user, item.owner_id, item.owner);
  await introduce(
    conversation,
    user,
    'listing',
    item,
    `Hi ${firstName(item.owner)}! Is this still available? When and where on campus could we meet?`,
  );
  return conversation;
}

export async function startWantConversation(want, user) {
  const conversation = await getOrCreateConversation(user, want.owner_id, want.owner);
  await introduce(
    conversation,
    user,
    'want',
    want,
    `Hi ${firstName(want.owner)}! I saw your request and I have one. When and where on campus would suit you to meet?`,
  );
  return conversation;
}

// The requester confirms they received what they wanted: close the request, then tell everyone who replied.
export async function markWantReceived(want, userId, chatIds = []) {
  const closed = await supabase
    .from('wanted_items')
    .update({ status: 'fulfilled' })
    .eq('id', want.id)
    .eq('user_id', userId)
    .select('id');
  if (closed.error) throw closed.error;
  if (!closed.data?.length) throw new Error('Could not close this request.');
  await Promise.allSettled(
    chatIds.map((id) =>
      sendChatMessage(
        id,
        `✅ I got "${want.title}" — thank you! I'm closing this request.`,
        userId,
      ),
    ),
  );
}

export async function sendChatMessage(conversationId, body, userId, ref = null) {
  unwrap(
    await supabase.from('messages').insert({
      conversation_id: conversationId,
      sender_id: userId,
      body,
      ...(ref ? { ref_kind: ref.kind, ref_id: ref.id, ref_title: ref.title } : {}),
    }),
  );
}