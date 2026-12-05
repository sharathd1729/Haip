from pydantic import BaseModel, Field


class CapabilityOut(BaseModel):
    key: str
    label: str
    category: str
    is_write: bool
    module_code: str | None = None
    risk: str

    class Config:
        from_attributes = True


class RoleCapabilityOut(BaseModel):
    role: str
    capability_key: str
    allowed: bool

    class Config:
        from_attributes = True


class RoleCapabilityEdit(BaseModel):
    """One cell of the matrix -- role x capability_key -> allowed."""
    role: str
    capability_key: str
    allowed: bool


class RoleCapabilityMatrix(BaseModel):
    """Full tenant matrix, keyed by role -> list of entries. Rows for every
    (role, capability_key) pair the tenant has, not just the granted ones --
    the settings UI needs to render every cell, on or off."""
    entries: list[RoleCapabilityOut]


class RoleCapabilityMatrixUpdate(BaseModel):
    """PUT body -- caller sends only the cells that changed."""
    edits: list[RoleCapabilityEdit]


class TenantRoleOut(BaseModel):
    """One owner-defined access role with how many people hold it and what it may do (granted keys only)."""
    key: str
    label: str
    description: str | None = None
    is_system: bool
    member_count: int
    capabilities: list[str]


class TenantRoleCreate(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=300)
    copy_from: str | None = Field(default=None, max_length=32)  # role key whose access to start from


class TenantRoleUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=300)
