#include <stdint.h>
#include "LzmaDec.h"

typedef struct {
    ISzAlloc allocator;
    uintptr_t scratch;
} DecoderArena;

static void *allocate(ISzAllocPtr allocator, size_t size)
{
    const uintptr_t start = ((const DecoderArena *)allocator)->scratch;
    if (size > UINTPTR_MAX - start)
        return NULL;
    const uintptr_t end = start + size;
    const size_t needed = end / 65536 + (end % 65536 != 0);
    const size_t current = __builtin_wasm_memory_size(0);
    if (needed > current && __builtin_wasm_memory_grow(0, needed - current) == (size_t)-1)
        return NULL;
    return (void *)start;
}

static void release(ISzAllocPtr allocator, void *address)
{
    (void)allocator;
    (void)address;
}

int decode(const Byte *source, SizeT input, const Byte *properties, Byte *output, SizeT size, uint32_t *summary)
{
    // LzmaDecode uses the output as its dictionary and allocates only its probability table.
    DecoderArena arena = {{allocate, release}, ((uintptr_t)output + size + 3) & ~(uintptr_t)3};
    ELzmaStatus status;
    const int result = LzmaDecode(output, &size, source, &input, properties, LZMA_PROPS_SIZE,
        LZMA_FINISH_END, &status, &arena.allocator);
    summary[0] = input;
    summary[1] = size;
    summary[2] = status;
    return result;
}
